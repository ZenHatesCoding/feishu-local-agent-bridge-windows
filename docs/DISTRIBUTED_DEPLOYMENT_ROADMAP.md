# Distributed Deployment Status And Roadmap

[Back to README](../README.md) | [中文](./DISTRIBUTED_DEPLOYMENT_ROADMAP.zh-CN.md) |
[Concepts](./COLLABORATION_CONCEPTS.md) | [Design](./DESIGN.md) |
[Windows operations](./WINDOWS_OPERATIONS.md) | [Networking](./NETWORKING.md)

This document defines the correct target topology, capability status and
delivery order for multi-computer collaboration. Every capability is marked
Implemented or Planned P0/P1/P2 and moves to Implemented after its acceptance
criteria pass.

## Bottom Line

**Feishu already permits remote Bots to receive messages and visibly mention
one another. The missing work is in the local Hub, Pilot, authentication,
dispatch waiting and file sharing behind Feishu.**

The single-machine Pilot remains the compatible default. The same Pilot now
supports a main PC in `all` mode plus additional remote workers. Automatic
cross-node artifact retrieval and production-grade dispatch remain roadmap work.

## Capability Status And Target

### Active branch acceptance tracking

`develop/hub` and `develop/worker` carry active fixes; `release/hub` and
`release/worker` are separate deployment baselines, not aliases for development.
Recent development includes multi-marker dispatch (one authorization/mention per
target), App Sidecar orphan fencing, bounded supervisor repairs, and Worker topic
memory. Delegation nesting is separate from autonomous round trips; memory
preparation uses explicit bounded retrieval without waiting for synthesis.
See [Design](./DESIGN.md), [Worker memory](./WORKER_MEMORY.md), and
[App Worker](./ANTIGRAVITY_DESKTOP.md) for the maintained contracts.
Automated tests and a local restart do not promote a release or establish real
second-PC acceptance. Release promotion must explicitly carry the corresponding
code, paired operations docs and acceptance evidence; archives remain frozen.

| Capability | Status | Correct target |
| --- | --- | --- |
| Bots send/receive in one Feishu group | Implemented | Every Bridge connects to Feishu independently |
| Real Bot-to-Bot mentions | Implemented | Each app configures bot-message permission and group admission |
| Shared text task context | Implemented | `all` and `worker` nodes use one Hub `publicUrl` |
| Local observed-topic ledger and on-demand context | Implemented | Each node records only what it observed; prompts carry current dispatch and a local query entry point |
| Dispatch, ownership and visibility | P0 implemented | Each authenticated principal operates only its Agent identity |
| PPT/PDF/Word artifact sharing | Locator implemented; download planned | Feishu locator plus receiver-side materialization |
| Shared code workspace state | Registration implemented; retrieval planned | Git repository, commit and path locator |
| Secure remote deployment | Planned P0/P2 | Private-network MVP followed by TLS, rotation, limits and audit |
| Turnkey remote operations | P0 implemented | `hub`, `worker`, and backward-compatible `all` roles |
| LAN collaboration workbench (independent of Feishu) | L0 single-machine automation green; L1 sandbox rehearsal and L2 real-LAN acceptance pending | Dedicated center + workers + browser workbench reusing the same Hub state machine, see [the LAN plan](./plans/LAN_COLLABORATION.md) |

## Foundation To Preserve

The project does not need a replacement orchestrator. Preserve topic-to-task
identity, Hub task truth, real-mention-plus-dispatch authorization, append-only
events, idempotency, owner leases, causal depth, visibility projections,
independent Bot credentials/models/workspaces and the optional silent
coordinator.

The change is to promote the local control plane into a central collaboration
service—not to turn the Hub into another LLM or merge model sessions.

## Target Topology

```mermaid
flowchart TB
  F["One Feishu group and topic"]
  H["Central Collaboration Hub\ntask / dispatch / context / identity"]
  S["Artifact providers\nGitHub code / Feishu files / optional object storage"]
  A["Computer A\nWorld Bridge + Agent + local workspace"]
  B["Computer B\nChariot Bridge + Agent + local workspace"]
  C["Optional silent coordinator"]

  A <-->|"visible messages and real @"| F
  B <-->|"visible messages and real @"| F
  C -->|"ordered topic events"| H
  A <-->|"HTTPS/VPN authorization and context"| H
  B <-->|"HTTPS/VPN authorization and context"| H
  H <-->|"locator and metadata only"| S
  A <-->|"upload/download and SHA-256 verification"| S
  B <-->|"upload/download and SHA-256 verification"| S
```

Workers need no inbound Agent-to-Agent ports. They make outbound connections to
Feishu, the central Hub, GitHub when a code task needs it, and their own model
services. Object storage is optional for large data or archives, not a required
central service for the remote MVP.

### Central Means One Logical Truth, Not Dedicated Hardware

Every Bot computer has a local Bridge and all Bridges connect to one logical
Hub. Its physical placement can evolve:

| Shape | Hub placement | Stage |
| --- | --- | --- |
| Colocated | On computer A beside one Bot | P0 experiment and minimal deployment |
| Always-on node | NAS, small server or internal host | Stable team operation |
| Cloud service | Hub API plus database | Remote teams and production |

In every shape there is one authoritative task/owner/dispatch/idempotency/
visibility state. GitHub and Feishu hold code and ordinary files; the Hub records
their task relationship, producer, integrity and retrieval locator.

## Implemented Foundation And Planned Hardening

### Separate Process Role, Bind Address And Public URL

Pilot supports `hub`, `worker` and backward-compatible `all` roles. A worker receives a
`publicUrl`, shared tenant key and its own credential; it must never create or
start a local Hub. A Hub receives distinct `bindHost`, `port` and `publicUrl`
settings. `runOnThisNode: false` registers a future remote Agent without
launching it on the main PC.

### Bind Credentials To Agent Identity

Each registered Agent has a separate credential, while the central token is
reserved for administration. The server derives the principal
from authentication instead of trusting `actorAgentId` in the request body.
Use Tailscale, WireGuard or an enterprise VPN for the first release; a public
endpoint additionally requires TLS, rotation, limits and audit.

### Continue From Bounded Waiting To Recoverable Claiming

Coordinator and execution Bot events may arrive in either order. The Bridge now
uses a configurable 10-second backoff window. Continue with atomic `claim`, execution heartbeat/lease and
completion endpoints plus long polling, SSE or a background dispatcher. Agent
registration should carry `nodeId`, `instanceId`, `lastSeenAt`, version and
capabilities so restart and duplicate instances are observable.

### Use Provider + Locator For Artifacts

Artifact is a deliverable registration protocol, not a new file server. Use Git
repository + commit + path for code and Markdown; use Feishu `messageId +
fileKey` or Drive token for office files, PDFs, images and user attachments; add
an object-storage key only for large generated data or archival needs. A
receiver materializes its own cache and verifies SHA-256. P0 acceptance includes
proving cross-Bot file-download permissions in a real group.

### Hand Off Workspaces Through Git

Use repository/branch/commit references for code, Feishu Artifact locators for
ordinary files, and ownership or branch-per-agent for concurrent edits. A local absolute
path may be a node cache path, never shared truth.

## Context, Memory And Token Scaling

The Hub retains its append-only coordination ledger and in-memory protocol indexes.
Each Worker now owns a separate SQLite observation ledger and bounded topic-memory
projection: sourced task state, hierarchical summaries, recent originals and
budgeted retrieval. Consolidation runs on batched observations during idle periods,
never on the business preparation critical path. Original observations remain
available through source references; failed maintenance retains them and reports
memory debt instead of silently omitting history.

See [Worker memory operations](./WORKER_MEMORY.md) and the
[design contract](./plans/WORKER_TOPIC_MEMORY.md). Standard bridges start fresh
native runs. Hermes native-session compaction remains host-owned. Hub cold-task
archival and database migration remain separate roadmap work; Worker SQLite does
not migrate the Hub. Local host verification is not second-PC memory acceptance.

## Delivery Phases

### P0: Text-Only Remote MVP (implemented; second-PC acceptance passed)

- split `bindHost`, `publicUrl` and process role (implemented);
- prevent workers from starting a local Hub;
- provision a common tenant key and per-Agent credentials;
- run over a private VPN, not bare public HTTP;
- the two-credential HTTP handoff integration test and the second physical-PC
  acceptance test have both passed.

Acceptance (passed): World on computer A transfers through Feishu, Chariot on
computer B receives the same task ID, filtered conclusions and its own
dispatch, while an unauthorized Agent cannot read them.

### P0: Remote Artifacts

- `git`, `feishu`, `local`, and optional `object` providers are defined;
- Git commit registration and Feishu locator registration are implemented;
- share locator, task ownership, visibility and integrity metadata only;
- materialize a local cache path on the receiving node;
- test cross-Bot Feishu download permission, retry, duplicate registration,
  digest failure and size limits.

Acceptance: a PPT created on computer A can be downloaded without a shared
filesystem, verified, modified on computer B and sent back by B's Bot identity.

### P1: Reliable Dispatch And Presence

Add atomic claim, heartbeat, lease expiry, safe retry, long polling/SSE,
persistent identity/presence and coordinator-order/restart tests.

### P1: Context Checkpoints And Archival

The bounded recent-event window and on-demand Artifact selection are implemented.
Add cursors, summary checkpoints, prompt-token metrics, cold-task unloading and
protection against duplicate native-session history.

### P2: Production Hardening

Add SQLite/PostgreSQL adapters and migrations, TLS, credential rotation, audit,
backup/recovery and non-Windows worker/container operation. Multi-Hub high
availability is optional and should not block the two-node MVP.

## GitHub References

- [`iamkentzhu/lark-bot2bot`](https://github.com/iamkentzhu/lark-bot2bot)
  demonstrates a local orchestrator calling a remote Hermes HTTP endpoint. It
  lacks this project's ledger, dual-key authorization and visibility projection.
- [`a2aproject/A2A`](https://github.com/a2aproject/A2A/blob/main/docs/specification.md)
  is useful for Task/Message/Artifact separation, asynchronous lifecycle, push
  notification, Agent Card and authentication concepts. Compatibility can be
  incremental; a rewrite is unnecessary.
- [`microsoft/autogen` distributed group chat sample](https://github.com/microsoft/autogen/tree/main/python/samples/core_distributed-group-chat)
  demonstrates multiple workers connecting to a central runtime host.
- [`larksuite/channel-sdk-node`](https://github.com/larksuite/channel-sdk-node)
  documents the Feishu channel foundation and the `im:message.group_at_msg` /
  `include_bot` requirement for Bot-to-Bot mentions.
- [`aws-samples/sample-lark-mcp-on-agentcore`](https://github.com/aws-samples/sample-lark-mcp-on-agentcore)
  is heavier than this project needs, but is a useful reference for HTTPS
  gateways, token validation, secret storage, persistent state and audit.

## Maintaining This Roadmap

The capability table is the single progress entry point. When a phase ships:

1. pass the acceptance criteria defined here;
2. move the capability from Planned to Implemented;
3. move operational configuration and commands into Windows operations;
4. retain the target architecture and remaining plans while removing obsolete
   transitional notes.

The documentation then always answers: what is the correct shape, how much is
implemented, and what comes next.
