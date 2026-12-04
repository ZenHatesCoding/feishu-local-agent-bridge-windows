import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { delimiter } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { CodexSandboxMode } from '../../config/permissions';
import { mergeProcessEnv, spawnProcess, type SpawnedProcessByStdio } from '../../platform/spawn';
import { prefixBridgeSystemPrompt } from '../bridge-system-prompt';
import { buildLarkChannelEnv, type LarkChannelEnvContext } from '../lark-channel-env';
import { LiveEvents } from '../live-events';
import { checkAgentAvailability, type AgentAvailability } from '../preflight';
import type { AgentAdapter, AgentBotIdentity, AgentRun, AgentRunOptions } from '../types';

const STEER = 'mcode/session/steer';
type Child = SpawnedProcessByStdio<Writable, Readable, Readable>;

interface Options {
  binaryPath: string;
  entryPath?: string;
  dataDir: string;
  sandbox: CodexSandboxMode;
  larkChannel?: LarkChannelEnvContext;
}

export class MiniMaxCodeAdapter implements AgentAdapter {
  readonly id = 'minimax-code';
  readonly displayName = 'MiniMax Code';
  private identity?: AgentBotIdentity;

  constructor(private readonly options: Options) {}

  setBotIdentity(identity: AgentBotIdentity): void {
    this.identity = identity;
  }

  checkAvailability(): Promise<AgentAvailability> {
    return checkAgentAvailability({
      agentId: this.id,
      agentName: this.displayName,
      command: this.options.binaryPath,
      binaryPath: this.options.binaryPath,
      args: this.args('--version'),
    });
  }

  async isAvailable(): Promise<boolean> {
    return (await this.checkAvailability()).ok;
  }

  run(opts: AgentRunOptions): AgentRun {
    if (!opts.cwd) throw new Error('MiniMax Code requires a working directory');
    if (!opts.memoryMode && (opts.sandbox ?? this.options.sandbox) !== 'danger-full-access') {
      const events = new LiveEvents();
      events.push({ type: 'error', message: 'MiniMax Code ACP requires full access. Workspace and read-only modes are unavailable.', terminationReason: 'failed' });
      return { runId: opts.runId, events: events.read(), stop: async () => {}, waitForExit: async () => true };
    }
    const env = mergeProcessEnv(process.env, {
      ...(opts.memoryMode ? {} : buildLarkChannelEnv(this.options.larkChannel)),
      ...opts.env,
      MINIMAX_DATA_DIR: this.options.dataDir,
      PATH: opts.memoryMode
        ? process.env.PATH
        : [process.env.LARK_COLLAB_COMMAND_DIR, process.env.PATH].filter(Boolean).join(delimiter),
    });
    const args = opts.memoryMode
      ? this.args('exec', '--mode', 'lightweight', '--permission', 'off', '--input', '-', '--input-format', 'json', '--output-format', 'json')
      : this.args('acp');
    const child = spawnProcess(this.options.binaryPath, args, {
      cwd: opts.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }) as Child;
    child.stderr.resume(); // MiniMax diagnostics can contain private provider and tool data.
    child.stdin.on('error', () => {}); // Process failure is handled by close/error below.
    const events = new LiveEvents();
    const exited = new Promise<number | null>(resolve => child.once('close', resolve));
    const waitForExit = (timeoutMs: number): Promise<boolean> => {
      if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        void exited.then(() => { clearTimeout(timer); resolve(true); });
      });
    };
    const stopProcess = async (): Promise<void> => {
      child.stdin.end();
      if (!await waitForExit(opts.stopGraceMs ?? 2000)) {
        child.kill();
        if (!await waitForExit(2000)) child.kill('SIGKILL');
      }
    };
    if (opts.memoryMode) {
      child.once('error', () => events.push({ type: 'error', message: 'Could not start MiniMax Code.', terminationReason: 'failed' }));
      void readMemoryResult(child, exited, events);
      child.stdin.end(JSON.stringify({ prompt: opts.prompt }));
      return { runId: opts.runId, events: events.read(), stop: stopProcess, waitForExit };
    }
    return runAcp(child, events, opts, prefixBridgeSystemPrompt(opts.prompt, this.identity), waitForExit, stopProcess);
  }

  private args(...args: string[]): string[] {
    return this.options.entryPath ? [this.options.entryPath, ...args] : args;
  }
}

function runAcp(
  child: Child,
  events: LiveEvents,
  opts: AgentRunOptions,
  prompt: string,
  waitForExit: AgentRun['waitForExit'],
  stopProcess: () => Promise<void>,
): AgentRun {
  let sessionId: string | undefined;
  let prompting = false;
  let steerable = false;
  let stopped = false;
  const client = new AcpConnection(child, (params: SessionUpdate) => {
    // Loading a session can replay previous turns. Only the new prompt may reach Feishu.
    if (!prompting || stopped || params?.sessionId !== sessionId || !params.update) return;
    const { sessionUpdate, content } = params.update;
    if (sessionUpdate === 'agent_message_chunk' && content?.type === 'text' && typeof content.text === 'string') {
      events.push({ type: 'text', delta: content.text });
    } else {
      events.push({ type: 'activity' });
    }
  });
  void (async () => {
    let stage = 'initialize ACP';
    try {
      const ready = await client.request<InitializeResult>('initialize', { protocolVersion: 1, clientCapabilities: {} }, 30_000);
      if (ready?.protocolVersion !== 1) throw new Error('unsupported ACP protocol');
      steerable = ready._meta?.['minimax-code/extensions']?.methods?.includes(STEER) === true;
      stage = opts.sessionId ? 'resume the session' : 'create a session';
      if (stopped) return;
      const config = { cwd: opts.cwd, mcpServers: [] };
      let session: SessionResult;
      if (opts.sessionId) {
        const method = ready.agentCapabilities?.sessionCapabilities?.resume ? 'session/resume' : 'session/load';
        session = await client.request<SessionResult>(method, { ...config, sessionId: opts.sessionId }, 30_000);
        sessionId = opts.sessionId;
      } else {
        session = await client.request<SessionResult>('session/new', config, 30_000);
        if (typeof session?.sessionId !== 'string' || !session.sessionId) throw new Error('missing ACP session ID');
        sessionId = session.sessionId;
      }
      if (stopped) return;
      stage = 'apply the full-access policy';
      await client.request('session/set_config_option', {
        sessionId, configId: 'permissionMode', value: 'bypassPermissions',
      }, 15_000);
      if (opts.model) {
        stage = 'select the requested model';
        const separator = opts.model.indexOf('/');
        if (separator <= 0 || separator === opts.model.length - 1) throw new Error('expected provider/model');
        const provider = encodeURIComponent(opts.model.slice(0, separator));
        const model = encodeURIComponent(opts.model.slice(separator + 1));
        const models = session.configOptions?.find(option => option.id === 'model');
        const prefix = 'm:' + provider + ':' + model + ':';
        const value = models?.currentValue?.startsWith(prefix) ? models.currentValue
          : models?.options?.find(option => option.value.startsWith(prefix))?.value;
        if (!value) throw new Error('model not available');
        await client.request('session/set_config_option', { sessionId, configId: 'model', value }, 15_000);
      }
      stage = 'read the attachments';
      const blocks = await promptBlocks(prompt, opts.images ?? []);
      if (stopped) return;
      stage = 'complete the prompt';
      prompting = true;
      const result = await client.request<PromptResult>('session/prompt', { sessionId, prompt: blocks });
      prompting = false;
      if (stopped || result?.stopReason === 'cancelled') {
        events.push({ type: 'done', terminationReason: 'interrupted' });
      } else if (result?.stopReason === 'end_turn') {
        events.push({ type: 'system', sessionId });
        if (result.usage) {
          events.push({ type: 'usage', inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, cachedInputTokens: result.usage.cachedReadTokens });
        }
        events.push({ type: 'done', sessionId, terminationReason: 'normal' });
      } else {
        events.push({ type: 'error', message: 'MiniMax Code did not complete the turn normally.', terminationReason: 'failed' });
      }
    } catch (error) {
      if (stopped) events.push({ type: 'done', terminationReason: 'interrupted' });
      else {
        const diagnostic = error instanceof AcpError && error.code === -32000
          ? ' Check the MiniMax Code account and model configuration.' : '';
        events.push({ type: 'error', message: 'MiniMax Code could not ' + stage + '.' + diagnostic, terminationReason: 'failed' });
      }
    } finally {
      prompting = false;
      child.stdin.end();
    }
  })();
  return {
    runId: opts.runId,
    events: events.read(),
    waitForExit,
    async steer(text) {
      if (!steerable || !prompting || stopped || !sessionId) throw new Error('MiniMax Code has no steerable active turn');
      const result = await client.request<{ mode?: string; turnId?: string }>(
        STEER, { sessionId, text, clientRequestId: randomUUID() }, 12_000,
      );
      if (result?.mode !== 'steered' || !result.turnId) throw new Error('MiniMax Code did not acknowledge steering');
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      if (prompting && sessionId) {
        client.notify('session/cancel', { sessionId });
        if (await waitForExit(opts.stopGraceMs ?? 2000)) return;
      }
      await stopProcess();
    },
  };
}

interface SessionUpdate {
  sessionId?: string;
  update?: { sessionUpdate?: string; content?: { type?: string; text?: string } };
}

interface InitializeResult {
  protocolVersion?: number;
  agentCapabilities?: { sessionCapabilities?: { resume?: object } };
  _meta?: { 'minimax-code/extensions'?: { methods?: string[] } };
}

interface SessionResult {
  sessionId?: string;
  configOptions?: Array<{ id: string; currentValue?: string; options?: Array<{ value: string }> }>;
}

interface PromptResult {
  stopReason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number };
}

class AcpError extends Error {
  constructor(readonly code: number) {
    super('MiniMax Code ACP request failed');
  }
}

class AcpConnection {
  private nextId = 0;
  private closed = false;
  private readonly pending = new Map<number, (error?: Error, result?: unknown) => void>();

  constructor(private readonly child: Child, onUpdate: (params: SessionUpdate) => void) {
    const disconnect = () => {
      this.closed = true;
      for (const complete of this.pending.values()) complete(new Error('MiniMax Code ACP disconnected'));
    };
    child.once('error', disconnect);
    child.once('close', disconnect);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.jsonrpc !== '2.0') return;
      if (message.method && message.id !== undefined) {
        // Never approve unexpected tool requests or fabricate answers to a questionnaire.
        if (message.method === 'session/request_permission') {
          this.send({ id: message.id, result: { outcome: { outcome: 'cancelled' } } });
        } else {
          this.send({ id: message.id, error: { code: -32601, message: 'Unsupported by the Feishu bridge' } });
        }
      } else if (message.method === 'session/update') {
        onUpdate(message.params);
      } else {
        this.pending.get(message.id)?.(message.error ? new AcpError(message.error.code) : undefined, message.result);
      }
    });
  }

  notify(method: string, params: object): void {
    this.send({ method, params });
  }

  request<Result = unknown>(method: string, params: object, timeoutMs?: number): Promise<Result> {
    if (this.closed || this.child.stdin.destroyed || this.child.stdin.writableEnded) {
      return Promise.reject(new Error('MiniMax Code ACP disconnected'));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const complete = (error?: Error, result?: unknown) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error) reject(error);
        else resolve(result as Result);
      };
      const timer = timeoutMs ? setTimeout(() => complete(new Error('MiniMax Code ACP request timed out')), timeoutMs) : undefined;
      this.pending.set(id, complete);
      this.send({ id, method, params });
    });
  }

  private send(message: object): void {
    if (!this.closed && !this.child.stdin.destroyed && !this.child.stdin.writableEnded) {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    }
  }
}

async function promptBlocks(text: string, paths: readonly string[]): Promise<object[]> {
  const blocks: object[] = [{ type: 'text', text }];
  let totalBytes = 0;
  for (const path of paths) {
    totalBytes += (await stat(path)).size;
    if (blocks.length > 20 || totalBytes > 100 * 1024 * 1024) throw new Error('MiniMax Code attachment limit exceeded');
    const bytes = await readFile(path);
    const mimeType = imageMimeType(bytes);
    if (!mimeType) throw new Error('MiniMax Code supports PNG, JPEG, GIF and WebP images');
    blocks.push({ type: 'image', mimeType, data: bytes.toString('base64') });
  }
  return blocks;
}

function imageMimeType(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

async function readMemoryResult(child: Child, exited: Promise<number | null>, events: LiveEvents): Promise<void> {
  let output = '';
  try {
    for await (const chunk of child.stdout.setEncoding('utf8')) {
      output += chunk;
      if (output.length > 256_000) {
        child.kill();
        throw new Error('memory output exceeded the limit');
      }
      events.push({ type: 'activity' });
    }
    if (await exited !== 0) throw new Error('maintenance process failed');
    const result = JSON.parse(output);
    if (result?.status !== 'succeeded' || typeof result.output !== 'string' || !result.output.trim()) throw new Error('no memory result');
    events.push({ type: 'text', delta: result.output });
    events.push({ type: 'done', terminationReason: 'normal' });
  } catch {
    events.push({ type: 'error', message: 'MiniMax Code memory maintenance did not complete.', terminationReason: 'failed' });
  }
}
