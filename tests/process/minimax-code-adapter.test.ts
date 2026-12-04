import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MiniMaxCodeAdapter } from '../../src/agent/minimax-code/adapter';
import type { AgentEvent, AgentRun } from '../../src/agent/types';

describe('MiniMax Code ACP', () => {
  let cwd: string;
  let adapter: MiniMaxCodeAdapter;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'bridge-minimax-'));
    const entryPath = join(cwd, 'acp.cjs');
    await writeFile(entryPath, fixture);
    adapter = new MiniMaxCodeAdapter({
      binaryPath: process.execPath,
      entryPath,
      dataDir: join(cwd, 'model'),
      sandbox: 'danger-full-access',
      larkChannel: { profile: 'magician' },
    });
  });

  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });

  it('resumes its own session, suppresses replay and private updates, and accepts native steering', async () => {
    const run = adapter.run({ runId: 'one', cwd, prompt: 'initial', sessionId: 'saved' });
    const events = await collect(run, async event => {
      if (event.type === 'text' && event.delta === 'ready') await run.steer!('revision');
    });
    expect(events).toEqual([
      { type: 'activity' },
      { type: 'text', delta: 'ready' },
      { type: 'text', delta: 'revision' },
      { type: 'system', sessionId: 'saved' },
      { type: 'done', sessionId: 'saved', terminationReason: 'normal' },
    ]);
    await expect(run.steer!('late')).rejects.toThrow('no steerable active turn');
  });

  it('cancels the pending prompt and does not persist an interrupted session', async () => {
    const run = adapter.run({ runId: 'two', cwd, prompt: 'cancel' });
    const events = await collect(run, async event => {
      if (event.type === 'text') await run.stop();
    });
    expect(events.at(-1)).toEqual({ type: 'done', terminationReason: 'interrupted' });
    expect(events.some(event => event.type === 'system')).toBe(false);
  });

  it('rejects restricted ACP policy and runs memory as an isolated lightweight request', async () => {
    const denied = adapter.run({ runId: 'three', cwd, prompt: 'restricted', sandbox: 'workspace-write' });
    expect(await collect(denied)).toMatchObject([{ type: 'error', terminationReason: 'failed' }]);
    const memory = adapter.run({ runId: 'four', cwd, prompt: 'maintenance', memoryMode: true, sandbox: 'read-only' });
    const result = await collect(memory);
    expect(result.filter(event => event.type !== 'activity')).toEqual([
      { type: 'text', delta: 'maintenance' },
      { type: 'done', terminationReason: 'normal' },
    ]);
  });
});

async function collect(run: AgentRun, onEvent?: (event: AgentEvent) => Promise<void>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  try {
    for await (const event of run.events) {
      events.push(event);
      await onEvent?.(event);
    }
    return events;
  } finally {
    if (!await run.waitForExit(1000)) await run.stop();
  }
}

const fixture = [
  "const readline = require('node:readline');",
  "const args = process.argv.slice(2);",
  "const send = body => console.log(JSON.stringify({ jsonrpc: '2.0', ...body }));",
  "if (args[0] === 'exec') {",
  "  let input = '';",
  "  process.stdin.setEncoding('utf8').on('data', chunk => input += chunk).on('end', () => {",
  "    const valid = args.includes('lightweight') && args.includes('off') && !process.env.LARK_CHANNEL_PROFILE;",
  "    console.log(JSON.stringify({ status: valid ? 'succeeded' : 'failed', output: JSON.parse(input).prompt }));",
  "  });",
  "} else {",
  "  let pending, sessionId;",
  "  const answer = (id, result) => send({ id, result });",
  "  const update = (sessionUpdate, text) => send({ method: 'session/update', params: { sessionId, update: { sessionUpdate, content: { type: 'text', text } } } });",
  "  readline.createInterface({ input: process.stdin }).on('line', line => {",
  "    const { id, method, params } = JSON.parse(line);",
  "    switch (method) {",
  "      case 'initialize': answer(id, { protocolVersion: 1, _meta: { 'minimax-code/extensions': { methods: ['mcode/session/steer'] } } }); break;",
  "      case 'session/load': sessionId = params.sessionId; update('agent_message_chunk', 'old output'); answer(id, {}); break;",
  "      case 'session/new': sessionId = 'new'; answer(id, { sessionId }); break;",
  "      case 'session/set_config_option': if (params.value === 'bypassPermissions') answer(id, {}); else process.exit(2); break;",
  "      case 'session/prompt':",
  "        if (!params.prompt[0].text.includes('lark-channel-bridge') || process.env.LARK_CHANNEL_PROFILE !== 'magician') process.exit(3);",
  "        pending = id; update('agent_thought_chunk', 'private'); update('agent_message_chunk', 'ready'); break;",
  "      case 'mcode/session/steer':",
  "        answer(id, { mode: 'steered', turnId: 'active-turn' }); update('agent_message_chunk', params.text);",
  "        answer(pending, { stopReason: 'end_turn' }); break;",
  "      case 'session/cancel': answer(pending, { stopReason: 'cancelled' }); break;",
  "      default: process.exit(4);",
  "    }",
  "  });",
  "}",
].join('\n');
