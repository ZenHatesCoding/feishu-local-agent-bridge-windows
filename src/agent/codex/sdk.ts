import { createInterface } from 'node:readline';
import { spawnProcess } from '../../platform/spawn';
import type { AgentEvent, AgentRun, AgentRunOptions } from '../types';
import { LiveEvents } from '../live-events';

// The SDK owns protocol negotiation, thread history, turn routing and interruption.
// This process boundary keeps each task's Feishu environment and credentials separate.
export function startSdkTurn(python: string, entry: string, binary: string, opts: AgentRunOptions,
  env: NodeJS.ProcessEnv, ignoreRules: boolean): AgentRun {
  const child = spawnProcess(python, ['-I', '-u', entry], {
    cwd: opts.cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const events = new LiveEvents();
  const pending = new Map<number, (ok: boolean) => void>();
  let serial = 0, ended = false, closed = false;
  let resolveExit!: () => void;
  const exit = new Promise<void>(resolve => { resolveExit = resolve; });
  const send = (data: unknown) => child.stdin!.write(JSON.stringify(data) + '\n');
  const finish = (event: AgentEvent) => {
    if (ended) return;
    ended = true;
    for (const settle of pending.values()) settle(false);
    events.push(event);
    child.stdin!.end();
  };
  const fail = (message: string) => finish({ type: 'error', message, terminationReason: 'failed' });
  child.stderr!.resume();
  child.on('error', err => fail(err.message));
  child.stdin!.on('error', () => fail('Codex SDK input closed'));
  child.on('close', code => {
    closed = true;
    resolveExit();
    fail('Codex SDK exited without a result (code ' + code + ')');
  });
  createInterface({ input: child.stdout!, crlfDelay: Infinity }).on('line', line => {
    if (ended) return;
    try {
      const event = JSON.parse(line);
      if (event.type === 'ack') pending.get(event.id)?.(!event.error);
      else if (event.type === 'done' || event.type === 'error') finish(event);
      else events.push(event);
    } catch { fail('Invalid Codex SDK output'); }
  });
  send({ binary, prompt: opts.prompt, threadId: opts.threadId, images: opts.images,
    model: opts.model, sandbox: opts.sandbox, ignoreRules });
  const waitForExit = (ms: number) => new Promise<boolean>(resolve => {
    if (closed) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    void exit.then(() => { clearTimeout(timer); resolve(true); });
  });
  return {
    runId: opts.runId, events: events.read(), waitForExit,
    async steer(text) {
      if (ended) throw Error('Codex turn ended');
      const id = ++serial;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => pending.get(id)?.(false), 15000);
        pending.set(id, ok => {
          clearTimeout(timer);
          pending.delete(id);
          if (ok) { events.push({ type: 'input_updated' }); resolve(); }
          else reject(Error('Codex SDK did not acknowledge the update'));
        });
        send({ op: 'steer', id, text });
      });
    },
    async stop() {
      if (!ended) send({ op: 'stop' });
      if (!await waitForExit(opts.stopGraceMs ?? 5000)) child.kill();
    },
  };
}
