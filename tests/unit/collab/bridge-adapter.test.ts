import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NormalizedMessage } from '@larksuite/channel';
import { afterEach, describe, expect, it } from 'vitest';
import { BridgeCollaborationAdapter, extractCollaborationHandoff } from '../../../src/collab/bridge-adapter';
import { stripRawFeishuMentionTokens } from '../../../src/collab/mentions';
import { CollaborationClient } from '../../../src/collab/client';
import { CollaborationHub } from '../../../src/collab/hub';
import { JsonlLedger } from '../../../src/collab/ledger';
import { CollaborationHubServer } from '../../../src/collab/server';

const openServers: CollaborationHubServer[] = [];

afterEach(async () => {
  await Promise.all(openServers.splice(0).map((server) => server.close()));
});

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'collab-adapter-'));
  const hub = new CollaborationHub(new JsonlLedger(join(dir, 'ledger.jsonl')), {
    agents: [
      { id: 'world', displayName: 'World' },
      { id: 'chariot', displayName: 'Chariot' },
      { id: 'justice', displayName: 'Justice' },
    ],
  });
  await hub.initialize();
  const server = new CollaborationHubServer(hub, {
    host: '127.0.0.1',
    port: 0,
    token: 'test',
    agentTokens: { world: 'world-test', chariot: 'chariot-test' },
  });
  openServers.push(server);
  const address = await server.listen();
  const client = new CollaborationClient({ baseUrl: `http://127.0.0.1:${address.port}`, token: 'test' });
  const agentClient = (agentId: string) =>
    new CollaborationClient({ baseUrl: `http://127.0.0.1:${address.port}`, token: `${agentId}-test` });
  return { hub, client, agentClient };
}

function message(input: {
  id: string;
  senderType: 'user' | 'app';
  senderId: string;
  content: string;
  threadId?: string;
  mentions?: Array<{ openId?: string; name?: string }>;
}): NormalizedMessage {
  return {
    chatId: 'chat',
    chatType: 'group',
    threadId: input.threadId ?? 'topic',
    messageId: input.id,
    senderId: input.senderId,
    content: input.content,
    mentionedBot: true,
    mentions: input.mentions ?? [],
    resources: [],
    raw: { sender: { sender_type: input.senderType } },
  } as unknown as NormalizedMessage;
}

describe('BridgeCollaborationAdapter', () => {
  it('extracts both parallel consultations and strips every control marker', () => {
    const parsed = extractCollaborationHandoff('Plan\n<collaboration_ask target="chariot">Write</collaboration_ask>\n<collaboration_ask target="justice">Draw</collaboration_ask>');
    expect(parsed.visibleContent).toBe('Plan');
    expect(parsed.ask).toEqual({ targetAgentId: 'chariot', content: 'Write' });
    expect(parsed.additionalActions).toHaveLength(1);
    expect(parsed.additionalActions![0]!.ask).toEqual({ targetAgentId: 'justice', content: 'Draw' });
  });

  it('dispatches both parsed consultations without changing the owner', async () => {
    const { hub, client } = await fixture();
    for (const id of ['world', 'chariot', 'justice']) hub.registerAgentIdentity(id, `ou_${id}`, {});
    const world = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const assigned = await world.intake(message({ id: 'parallel', senderType: 'user', senderId: 'user', content: 'Plan' }));
    const parsed = extractCollaborationHandoff('Plan\n<collaboration_ask target="chariot">Write</collaboration_ask>\n<collaboration_ask target="justice">Draw</collaboration_ask>');
    for (const action of [parsed, ...(parsed.additionalActions ?? [])]) {
      await world.createAsk({ taskId: assigned.taskId!, dispatchId: assigned.dispatchId!, runId: 'parallel', ...action.ask! });
    }
    expect(hub.listDispatches('chariot')).toContainEqual(expect.objectContaining({ reason: 'ask', objective: 'Write', status: 'pending' }));
    expect(hub.listDispatches('justice')).toContainEqual(expect.objectContaining({ reason: 'ask', objective: 'Draw', status: 'pending' }));
    await world.finishRun(assigned.taskId!, parsed.visibleContent, 'parallel', assigned.dispatchId!, true);
    expect(hub.getTask(assigned.taskId!)?.ownerAgentId).toBe('world');
  });
  it('extracts a bridge-owned handoff without exposing its control marker', () => {
    expect(extractCollaborationHandoff('Finding\n<collaboration_handoff target="chariot">Please rebut point 2</collaboration_handoff>'))
      .toEqual({ visibleContent: 'Finding', handoff: { targetAgentId: 'chariot', content: 'Please rebut point 2' } });
  });
  it('extracts a normal reply invitation without turning it into a handoff', () => {
    expect(extractCollaborationHandoff('Argument\n<collaboration_reply target="chariot">Please rebut point 2</collaboration_reply>'))
      .toEqual({ visibleContent: 'Argument', reply: { targetAgentId: 'chariot', content: 'Please rebut point 2' } });
  });

  it('extracts a consultation without transferring ownership', () => {
    expect(extractCollaborationHandoff('Finding\n<collaboration_ask target="chariot">Review the risk</collaboration_ask>'))
      .toEqual({ visibleContent: 'Finding', ask: { targetAgentId: 'chariot', content: 'Review the risk' } });
  });

  it('flags an unclosed terminal marker for correction instead of delegating it', () => {
    expect(extractCollaborationHandoff('Finding\n<collaboration_handoff target="chariot">Please rebut point 2'))
      .toEqual({
        visibleContent: 'Finding',
        malformed: { kind: 'handoff', targetAgentId: 'chariot', content: 'Please rebut point 2' },
      });
  });

  it('does not treat an unclosed marker embedded in ordinary text as a correction request', () => {
    expect(extractCollaborationHandoff('Explain <collaboration_handoff target="chariot"> as a literal example.'))
      .toEqual({ visibleContent: 'Explain <collaboration_handoff target="chariot"> as a literal example.' });
  });

  it('never lets raw Feishu IDs leak into visible collaboration text', () => {
    expect(stripRawFeishuMentionTokens('请 @ou_abc123 Star 接手')).toBe('请 Star 接手');
  });

  it('drops a hand-written @open_id address before the bridge emits its real mention', async () => {
    const { hub, client } = await fixture();
    const chariotOpenId = 'ou_ae9b3ab812ab5380a4a58b888b2e9985';
    hub.registerAgentIdentity('chariot', chariotOpenId, {});
    const world = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const assigned = await world.intake(message({
      id: 'human-address', senderType: 'user', senderId: 'user', content: 'Keep going',
    }));

    const target = await world.createHandoff({
      taskId: assigned.taskId!,
      dispatchId: assigned.dispatchId!,
      targetAgentId: 'chariot',
      content: `@${chariotOpenId} Chariot，第 2 页交付完成，请继续第 3 页。`,
      runId: 'run-address',
    });

    expect(target.content).toBe('第 2 页交付完成，请继续第 3 页。');
    const context = JSON.stringify(hub.getContext(assigned.taskId!, 'world'));
    expect(context).toContain('第 2 页交付完成，请继续第 3 页。');
    expect(context).not.toContain(chariotOpenId);
  });
  it('injects shared context for a human assignment', async () => {
    const { hub, client } = await fixture();
    const adapter = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const decision = await adapter.intake(message({
      id: 'human-1', senderType: 'user', senderId: 'user', content: 'Analyze deeply',
    }));
    expect(decision).toMatchObject({ managed: true, respond: true });
    expect(decision.promptContext).toContain('collaboration_context');
    expect(decision.promptContext).toContain('Analyze deeply');
    await adapter.finishRun(decision.taskId!, 'World accepted architecture A', 'run-1', decision.dispatchId!, true);
    expect(JSON.stringify(hub.getContext(decision.taskId!, 'world')))
      .toContain('World accepted architecture A');
  });

  it('returns every completed consultation to the Hub-resolved current owner', async () => {
    const { hub, client } = await fixture();
    hub.registerAgentIdentity('world', 'ou_world', {});
    hub.registerAgentIdentity('chariot', 'ou_chariot', {});
    const world = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const chariot = new BridgeCollaborationAdapter(client, 'chariot', 'tenant');
    const assigned = await world.intake(message({
      id: 'human-consultation', senderType: 'user', senderId: 'user', content: 'Own and assess this',
    }));
    await world.createAsk({
      taskId: assigned.taskId!,
      dispatchId: assigned.dispatchId!,
      targetAgentId: 'chariot',
      content: 'Assess the risk and report your conclusion.',
      runId: 'run-ask',
    });
    const consultation = await chariot.intake(message({
      id: 'world-consultation', senderType: 'app', senderId: 'world-bot', content: 'Please assess the risk',
    }));

    expect(consultation.dispatchReason).toBe('ask');
    const finalized = await chariot.finishRun(
      consultation.taskId!,
      'The material risk is bounded.',
      'run-chariot-answer',
      consultation.dispatchId!,
      true,
    );

    expect(finalized.returnTarget).toMatchObject({
      id: 'world', openId: 'ou_world', dispatchId: expect.any(String),
    });
    expect(hub.listDispatches('world')).toContainEqual(expect.objectContaining({
      id: finalized.returnTarget!.dispatchId,
      reason: 'return',
      status: 'pending',
    }));
  });

  it('asks the Hub for one generic marker-repair prompt, without creating a delegation', async () => {
    const { hub, client } = await fixture();
    const adapter = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const decision = await adapter.intake(message({
      id: 'repair-1', senderType: 'user', senderId: 'user', content: 'Get Justice to review this',
    }));

    const prompt = await adapter.requestMarkerRepair({
      taskId: decision.taskId!,
      dispatchId: decision.dispatchId!,
      runId: 'run-repair-1',
      kind: 'ask',
      targetAgentId: 'chariot',
      content: 'Review the risks.',
    });

    expect(prompt).toContain('SYSTEM VALIDATION ERROR');
    expect(prompt).toContain('<collaboration_ask target="chariot">');
    expect(hub.listDispatches('chariot')).toHaveLength(0);
    await expect(adapter.requestMarkerRepair({
      taskId: decision.taskId!,
      dispatchId: decision.dispatchId!,
      runId: 'run-repair-2',
      kind: 'ask',
      targetAgentId: 'chariot',
      content: 'Review the risks.',
    })).rejects.toThrow('only once per run');
  });

  it('preserves all structured human mentions when one bridge reports the event', async () => {
    const { hub, client } = await fixture();
    const roster = [
      { id: 'world', displayName: 'World' },
      { id: 'chariot', displayName: 'Chariot' },
    ];
    const world = new BridgeCollaborationAdapter(client, 'world', 'tenant', 'distributed', undefined, roster);
    const decision = await world.intake(message({
      id: 'human-fanout', senderType: 'user', senderId: 'user', content: 'Review independently',
      mentions: [{ name: 'World' }, { name: 'Chariot' }],
    }));

    expect(decision.respond).toBe(true);
    expect(hub.listDispatches('world')).toHaveLength(1);
    expect(hub.listDispatches('chariot')).toHaveLength(1);
  });

  it('snapshots accepted inbound attachments into shared task context', async () => {
    const { hub, client } = await fixture();
    const root = await mkdtemp(join(tmpdir(), 'collab-inbound-artifact-'));
    const source = join(root, 'input.pdf');
    await writeFile(source, 'pdf bytes');
    const adapter = new BridgeCollaborationAdapter(client, 'world', 'tenant', 'distributed', join(root, 'shared'));
    const decision = await adapter.intake(message({
      id: 'human-file', senderType: 'user', senderId: 'user', content: 'Review this file',
    }));
    await adapter.recordAttachments(decision.taskId!, [{
      absPath: source,
      path: source,
      kind: 'file',
      size: 9,
      mime: 'application/pdf',
      hash: 'input-hash',
      source: 'lark',
      sourceMessageId: 'human-file',
      sourceFileKey: 'file_key',
      originalName: 'input.pdf',
      requiredness: 'optional',
      decision: 'accepted',
    }]);
    expect(hub.getArtifacts(decision.taskId!, 'world')).toMatchObject([{
      name: 'input.pdf',
      sourceMessageId: 'human-file',
      sourceFileKey: 'file_key',
    }]);
  });

  it('requires a structured dispatch before accepting an agent mention', async () => {
    const { hub, client } = await fixture();
    const world = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const chariot = new BridgeCollaborationAdapter(client, 'chariot', 'tenant');
    const assigned = await world.intake(message({
      id: 'human-1', senderType: 'user', senderId: 'user', content: 'Design it',
    }));

    const unauthorized = await chariot.intake(message({
      id: 'bot-early', senderType: 'app', senderId: 'world-bot', content: 'Please continue',
      threadId: 'another-topic',
    }));
    expect(unauthorized).toMatchObject({ managed: true, respond: false });

    await hub.submit({
      type: 'handoff',
      idempotencyKey: 'handoff-1',
      taskId: assigned.taskId!,
      actorAgentId: 'world',
      causedByDispatchId: assigned.dispatchId!,
      targetAgentId: 'chariot',
      content: 'Implement the accepted design',
    });
    const authorized = await chariot.intake(message({
      id: 'bot-after-handoff', senderType: 'app', senderId: 'world-bot', content: '@Chariot continue',
    }));
    expect(authorized).toMatchObject({ managed: true, respond: true });
    expect(authorized.promptContext).toContain('Implement the accepted design');
  });

  it('manages ordinary groups and leaves direct messages on the original bridge path', async () => {
    const { client } = await fixture();
    const adapter = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const msg = message({ id: 'regular', senderType: 'user', senderId: 'u', content: 'hello' });
    delete (msg as { threadId?: string }).threadId;
    expect(await adapter.intake(msg)).toMatchObject({ managed: true, respond: true, dispatchId: expect.any(String) });
    expect(await adapter.intake({ ...msg, chatType: 'p2p' } as NormalizedMessage)).toEqual({ managed: false, respond: true });
  });
  it('retains quiet group observations for a later mention without accepting work early', async () => {
    const { hub, client } = await fixture();
    const observer = new BridgeCollaborationAdapter(client, 'world', 'tenant');
    const receiver = new BridgeCollaborationAdapter(client, 'chariot', 'tenant');
    const first = { ...message({ id: 'quiet', senderType: 'user', senderId: 'u', content: '必须交付三页，包含对比表' }), threadId: undefined, mentionedBot: false };
    expect(await observer.intake(first, { observeOnly: true })).toMatchObject({ managed: true, respond: false });
    expect((await client.dispatches('world')).dispatches).toHaveLength(0);
    expect((await client.dispatches('chariot')).dispatches).toHaveLength(0);
    const next = await receiver.intake({ ...first, messageId: 'later', mentionedBot: true, content: '根据上面要求开始' });
    expect(next).toMatchObject({ managed: true, respond: true });
    expect(JSON.stringify(hub.getContext(next.taskId!, 'chariot'))).toContain('必须交付三页，包含对比表');
    expect(next.promptContext).toContain('"scope":"chat"');
    expect(hub.getTask(next.taskId!)?.address).toMatchObject({ threadId: '_chat' });
    const other = await receiver.intake({ ...first, chatId: 'other-group', messageId: 'other', mentionedBot: true, content: '另一个任务' });
    expect(JSON.stringify(hub.getContext(other.taskId!, 'chariot'))).not.toContain('必须交付三页');
  });

  it('records another bot’s mention before the addressed worker routes it', async () => {
    const { hub, agentClient } = await fixture();
    const roster = [{ id: 'world', displayName: 'World' }, { id: 'chariot', displayName: 'Chariot' }];
    const observer = new BridgeCollaborationAdapter(agentClient('world'), 'world', 'tenant', 'distributed', undefined, roster);
    const receiver = new BridgeCollaborationAdapter(agentClient('chariot'), 'chariot', 'tenant', 'distributed', undefined, roster);
    const observed = message({
      id: 'chariot-only', senderType: 'user', senderId: 'user', content: 'Implement the plan',
      mentions: [{ name: 'Chariot' }],
    });

    const passive = await observer.intake({ ...observed, mentionedBot: false }, { observeOnly: true });
    expect(passive).toMatchObject({ managed: true, respond: false });
    expect(hub.listDispatches('world')).toHaveLength(0);
    expect(hub.listDispatches('chariot')).toHaveLength(0);

    const addressed = await receiver.intake(observed);
    expect(addressed).toMatchObject({ managed: true, respond: true, taskId: passive.taskId });
    expect(hub.listDispatches('chariot')).toHaveLength(1);
    expect(hub.getTask(addressed.taskId!)?.ownerAgentId).toBe('chariot');
  });

  it('lets the silent coordinator be the only event writer', async () => {
    const { hub, client } = await fixture();
    const address = { tenantKey: 'tenant', chatId: 'chat', threadId: 'topic' };
    const routed = await hub.submit({
      type: 'message',
      idempotencyKey: 'feishu-message:coordinated',
      address,
      messageId: 'coordinated',
      actor: { type: 'human', id: 'user' },
      content: 'Coordinator saw this first',
      targetAgentIds: ['chariot'],
    });
    const adapter = new BridgeCollaborationAdapter(client, 'chariot', 'tenant', 'coordinator');
    const decision = await adapter.intake(message({
      id: 'coordinated', senderType: 'user', senderId: 'user', content: 'Coordinator saw this first',
    }));
    expect(decision).toMatchObject({
      managed: true,
      respond: true,
      taskId: routed.task.id,
    });
  });
});
