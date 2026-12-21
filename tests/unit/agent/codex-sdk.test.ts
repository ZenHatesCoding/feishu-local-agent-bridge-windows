import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { startSdkTurn } from '../../../src/agent/codex/sdk';
const spawn = vi.hoisted(() => vi.fn());
vi.mock('../../../src/platform/spawn', () => ({ spawnProcess: spawn }));

function launch() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  spawn.mockReturnValue(child);
  const writes: Record<string, unknown>[] = [];
  child.stdin.on('data', data => writes.push(JSON.parse(data.toString())));
  const run = startSdkTurn('python', 'run.py', 'codex', {
    runId: 'run', cwd: '/work', prompt: 'hello', threadId: 'bound', sandbox: 'read-only', images: ['x.png'],
  }, {}, true);
  return { child, run, writes };
}

it('forwards the exact thread, image and policy, and only acknowledges confirmed steering', async () => {
  const { child, run, writes } = launch();
  expect(writes[0]).toMatchObject({ threadId: 'bound', sandbox: 'read-only', images: ['x.png'] });
  const steering = run.steer!('correction');
  expect(writes[1]).toEqual({ id: 1, op: 'steer', text: 'correction' });
  child.stdout.write('{"type":"ack","id":1}\n');
  await steering;
  child.stdout.write('{"type":"text","delta":"final"}\n{"type":"done","terminationReason":"normal"}\n');
  child.emit('close', 0);
  const events = [];
  for await (const event of run.events) events.push(event.type);
  expect(events).toEqual(['input_updated', 'text', 'done']);
  expect(await run.waitForExit(10)).toBe(true);
});

it('rejects an outstanding update on process loss without starting another task', async () => {
  const { child, run } = launch();
  const pending = run.steer!('correction');
  child.emit('close', 1);
  await expect(pending).rejects.toThrow('acknowledge');
  const events = [];
  for await (const event of run.events) events.push(event.type);
  expect(events).toEqual(['error']);
});
