# Feishu Multi-Agent Collaboration Design

[Back to README](../README.md) | [中文](./DESIGN.zh-CN.md) |
[Concepts](./COLLABORATION_CONCEPTS.md) | [Product vision](./PRODUCT_VISION.md) |
[产品目标](./PRODUCT_VISION.zh-CN.md) |
[Windows operations](./WINDOWS_OPERATIONS.md) | [Distributed roadmap](./DISTRIBUTED_DEPLOYMENT_ROADMAP.md)

## One-Sentence Architecture

Feishu carries visible human/agent conversation and real notifications. The
local Hub carries machine-verifiable conversation state, context visibility and
attention authorization. One Feishu topic is one conversation; mentioning an
agent grants it one authorized response turn. Work ownership is an explicit
annotation, not a side effect of every message.

## The Soul: Share Conversation State, Not Model Mind-State

All admitted groups use this protocol. Topic addresses retain their existing
tenant/chat/thread identity. An ordinary group uses tenant/chat/`_chat`; this
reserved boundary is internal protocol data, never a Feishu thread ID. Local
memory and ledger scope for an ordinary group remains just its chat ID.
Admitted observations reach the local ledger and Hub before reply gating;
no mention means no model execution. A later mention receives the same bounded
worker memory used in topics. Other groups/topics remain isolated. The Hub
envelope stays small; this does not reintroduce unbounded history injection.

Putting four independent bots in a group is not collaboration. Each bridge has
its own events and model session, so the next agent cannot reliably know what
the previous one completed. Broadcasting every message causes races and loops;
merging all model sessions leaks private runtime data and pollutes context.

The Hub therefore shares a filtered, auditable conversation projection, with an
optional work projection when participants explicitly assign work:

- original requirements and later user constraints;
- accepted conclusions, decisions, evidence and risks;
- artifacts, commits, documents and open questions;
- completed work, failures and explicit next steps.

It does not share raw chain-of-thought, scratch work, irrelevant tool logs,
model session metadata, App Secrets, tokens or unrelated topics. Agents retain
their own models, reasoning depth, speed, tools and memory.

## Correctness Comes From Boundaries

Collaboration spans three planes that must align without being conflated:

| Plane | Source of truth | Responsibility |
| --- | --- | --- |
| Control | Hub ledger | Tasks, ownership, dispatch, causality, lifecycle and idempotency |
| Messaging | Feishu | Visible conversation, real mentions, topics and file delivery |
| Execution | Agent bridge | Model process, workspace, login, network and current bot identity |

A text mention is not authorization, a dispatch is not a physical wake-up, and
a model name is not a Feishu sending identity. Consequently, one run consumes
one dispatch addressed to it; child actions cite that active parent dispatch;
messages and files use the current bridge profile; every bot independently
passes group admission; and proxy settings are scoped to the process that needs
them rather than inherited by the whole system.

```mermaid
flowchart LR
  U["User and Feishu topic"]
  A["Claude / Codex / Antigravity / DeepSeek / Hermes"]
  H["Collaboration Hub"]
  L["Append-only ledger and artifact registry"]
  U <-->|"visible messages and real @"| A
  A <-->|"events, authorization, filtered context"| H
  H <--> L
```

## Topic Is The Task Boundary

```text
tenantKey + chatId + threadId -> taskId
```

Messages in one topic belong to one task. Two topics in the same group remain
isolated. Direct messages and non-topic group messages keep ordinary bridge
behavior unless explicitly configured otherwise. The boundary comes from a
structure the user can see, not from a model guess.

## Real Mention Plus Dispatch

A real Feishu `@` and a Hub `dispatch` are two separate keys:

- the mention is the physical, user-visible wake-up signal;
- dispatch is the logical authorization to perform specified work.

A human mention can assign work directly. An agent must first record a
structured `handoff`, `ask` or `return`, then visibly mention the target in the
same topic. A text-only mention without pending authorization is ignored. Each
dispatch is consumed once, is tied to the active dispatch that caused it, and
has an idempotency key. The loop guard applies to the depth of that causal
chain—not to the lifetime number of delegations in a topic. Consultation returns
close their delegation frame; they do not increase nesting. Autonomous round trips
are separately bounded by `maxConversationTurns` for reply, ask and handoff chains.
Every new human
assignment starts a new root at depth 1, so a long-lived topic never becomes
unusable merely because it has accumulated legitimate work. The causal-depth
ceiling only stops unbounded Agent-to-Agent recursion.

When one human message mentions several bots, every receiving bridge preserves
the complete structured mention list contained in that one Feishu event. The
first authenticated mentioned bridge submits the whole set and the Hub creates
all target dispatches atomically; later deliveries are idempotent. A bridge may
submit a set only when it is itself among the structured targets. Callback
arrival order therefore cannot make only the first bot respond.

Dispatches have an explicit lifecycle: `pending -> accepted -> completed` or
`pending -> accepted -> failed`. A child action must name an accepted parent
dispatch for the same task and actor. This prevents stale work from spawning
new work and makes failed runs auditable instead of leaving them accepted.

An Agent delegates by placing one `collaboration_reply`, `collaboration_ask` or
`collaboration_handoff` marker in its final answer. The Bridge, rather than the
model, consumes that marker, records the causal action, resolves the target's
current identity, and sends the one real mention in the same topic. A final answer
may contain multiple complete markers: the Bridge dispatches each in order and
removes all of them from visible text. Use separate `ask` markers for parallel
subtasks without changing ownership; `handoff` still transfers ownership. Each
target retains its own dispatch authorization and delivery failure report.
The prompt
contains only the Hub roster observed for that Feishu group; it never exposes
an `open_id`, a shell command, or a global bot list. Absence from that roster
means unknown, not absent from the group. Raw Feishu IDs are removed from
visible collaboration text, and a delivery failure is reported in the topic
instead of being silently logged.

An `ask` has one additional bridge-owned completion rule shared by every Bot
adapter: the consulted Bot returns only its result and artifacts. Once the Hub
has atomically recorded that return, it resolves the **current** owner and
creates the return dispatch; the producing Bridge sends that same final result
with one real Feishu mention of that owner. A consulted model must not emit a
second `reply`/`handoff`/`ask` marker to wake the owner. The Bridge ignores such
a marker for that run, so Codex, Claude, Antigravity, DeepSeek Harness and
Hermes cannot produce duplicate owner wake-ups merely because their prompting
or model behavior differs.

Each computer keeps an append-only local topic ledger containing only messages,
downloaded attachments and Bot results that its own bridges actually observed.
Bots on that computer can query it on demand. It is never copied to another
computer and local paths are never treated as portable. Hub prompts carry the
current dispatch and a local query command instead of a growing transcript.

A collaboration marker is executable only when its opening and closing tags
are both present. For a terminal unclosed marker, the Hub records one
Hub-authorized `repair` action and returns a fixed correction instruction to
the originating bridge. That bridge asks the same Bot to regenerate only the
complete marker. No dispatch or real mention is created from malformed text;
the Hub permits at most one repair for the active run, after which the run is
recorded as failed if the marker is still invalid.

The identity registry contains routing metadata, never credentials. Each bot's
credentials remain in its profile. The pilot prepends an identity-neutral
`lark-cli` entry point that preserves the current bridge environment; stale
same-name scripts in an external workspace therefore cannot make one agent send
as another.

## Ownership State Machine

| Action | Ownership | Target use |
| --- | --- | --- |
| `assign` | Move to the human-mentioned agent | Initial selection or manual reassignment |
| `handoff` | Transfer to target | Continue the main task |
| `ask` | Keep current owner | Focused review or consultation |
| `return` | Keep current owner | Return findings/artifacts and bridge-wake the current owner once |
| `complete` | Close task | Owner confirms completion |
| `repair` | Keep current owner | One Hub-authorized retry for an invalid collaboration marker |

Only the current owner may hand off, ask or complete. The Hub maintains an
owner lease and derives state by replaying its append-only ledger, so bots do
not hold conflicting copies of task truth.

## Context Envelope

Before the original user message, an authorized bridge injects:

```text
collaboration_context
  contract: taskId, currentOwner, yourDispatch, rules
  localJournal: this node's topic scope and the local-context query command

bridge_context
  chatId, threadId, sender, mentions, message IDs

original user message
```

`yourDispatch` remains the single objective for this run; history cannot bury
it. The model is asked for conclusions, evidence, artifact paths and next
steps, not private reasoning. Its final visible response is recorded both as a
Hub task event and in the local node journal.

The Hub ledger remains the append-only control-plane fact source. Each Worker
owns a separate observation ledger and bounded topic-memory projection.
Topics use chatId:threadId; ordinary groups use chatId. Only messages, downloaded
attachments and visible results actually observed by that Worker are recorded.
Memory is not synchronized between Workers, and local paths are not cross-node
Artifact locators.

Pilot enables SQLite memory by default. The Worker injects sourced current state,
summary cards and recent originals, with cumulative limits for further retrieval.
Automatic consolidation preserves sources and blocks silent history loss when
maintenance fails. Bound commands enforce instance, topic and run fences.
See [Worker memory operations](./WORKER_MEMORY.md).
Group turns normally start fresh. Codex SDK mode resumes a worker-local native thread for the same scope, workspace and policy; Hermes retains ownership of native
sessions. Hub cold storage and Hermes-native session compaction remain separate.

## Causal Depth, Not Topic Age

`hop` is the depth of nested work delegation, not a message counter. `ask` and
`handoff` add a level; a consultation return restores its parent's level, and
ordinary replies do not deepen nesting. Independent autonomous-turn accounting
still counts every causal message, including returns, and prevents a new reply,
ask or handoff beyond `maxConversationTurns`; a final return remains deliverable.
Depth is derived from ancestry, including historical ledgers with old hop values;
no ledger rewrite or session reset is required. Every new human assignment
creates a root at depth 1; only an ask/handoff child adds a delegation frame. A topic
may therefore host any number of legitimate human turns without becoming
permanently unusable. `maxCausalDepth` limits only recursive wake-up chains.
Legacy `maxHops` is accepted for manifest migration, but new configuration uses
the causal name.

A child action must reference an accepted dispatch for the same task whose
target is the acting agent. Bridges close every accepted dispatch as
`completed` or `failed`, so stale and failed runs cannot silently remain active.

## Visibility

| Visibility | Readers | Typical content |
| --- | --- | --- |
| `task-public` | Task participants | Requirements, accepted decisions and results |
| `handoff` | Both sides of a transfer | Transfer-specific instructions |
| `targeted` | Named agent | Focused question/answer |
| `private-runtime` | Producing agent | Non-shareable runtime information |
| `secret` | Nobody; rejected from ledger | Tokens and App Secrets |

Participation is itself a gate. An agent that has never been assigned,
consulted or handed the task cannot query that task projection. Filtering is
performed by the Hub, not merely requested in a prompt.

This is protocol isolation, not OS isolation. Processes running as the same
Windows user may still access files that user can access. Use separate users,
containers or remote workers for hard confidentiality.

## Files Are First-Class Artifacts

PPTX, DOCX, XLSX, PDF, images and archives cannot be handed off reliably as a
temporary path in prose. The artifact store snapshots by content:

```text
.runtime/artifacts/<taskId>/<sha256>/<safe-file-name>
```

An artifact records its stable ID, original name, type, absolute shared path,
SHA-256, byte length, creator, visibility and available Feishu message/file
keys. `collab-artifact.cmd publish` snapshots the file, sends it through the
current bot identity, then records the event only after delivery succeeds.
Inbound attachments are also snapshotted after bridge validation.

Every Pilot-launched Agent also receives its own Hub credential through an
explicit local tool-boundary capability. Normal bridges use the conventional
credential environment name; tool runtimes that intentionally scrub
credential-shaped ambient variables use this declared capability instead. The
capability is per-Agent, remains local to that Agent process tree, and is never
put in prompts, logs, or the ledger. This makes artifact delivery independent
of a model runtime's environment-scrubbing policy without granting an Agent
another Bot's identity.

Registration does not make file bytes part of every prompt. Catalog metadata is
cheap and always bounded; a full Artifact record is exposed only when the
current dispatch references that file. `collab-artifact.cmd resolve --name`
provides explicit on-demand retrieval without replaying every old deliverable.

Transport idempotency keys are bounded protocol fields. They are derived from
bounded task/agent/content-hash components to satisfy the platform limit; the
full SHA-256 remains in the artifact record for integrity and deduplication.

Hermes keeps native attachment sending. The isolated Hook detects real output
paths, snapshots them and records the same protocol event. Hermes source, venv,
configuration, sessions, memories and skills are not replaced.

Artifact is a protocol abstraction for a deliverable; it does not require the
Hub to store file bytes. The current single-machine provider is the
`.runtime/artifacts` snapshot. The distributed target uses pluggable locators:
Git repository/commit/path for code and Markdown; Feishu message/file or Drive
references for office files, PDFs, images and user attachments; optional object
storage for large data. The Hub retains task relationship, producer,
visibility, digest and locator, while the receiving Bridge materializes a local
cache path.

This separation allows storage providers to evolve without changing task,
dispatch or context semantics and without requiring a separate central file
server merely to obtain Artifact semantics.

## Network Is Per-Agent Capability

The Hub and Feishu channel remain direct. A model CLI that needs a proxy gets
it only in that agent's child environment, with localhost excluded so Hub calls
stay local. For Antigravity, the launcher may derive the current Windows user
proxy for `agy.exe`; it does not reinstall the agent, modify authentication
state, or leak proxy variables to other agents. Connectivity, bridge health and
authentication are separate diagnostic dimensions.

## Updating an active task

Within the same conversation and Agent instance, an authorized text correction
can enter the active native run rather than create a second queued job. The Hub
still owns admission and task identity; the bridge serializes native receipts
and finalizes against the latest accepted dispatch. This does not share private
sessions across Agents. Transport support, queue exceptions, uncertain delivery
and cancellation limits are maintained in [Agent bridges](./AGENT_BRIDGES.md#active-task-text-updates).

## Local storage failures and execution boundaries

The Agent transport and shared persistence have different failure boundaries:

| Path | Design and failure consequence |
| --- | --- |
| Codex app-server, DeepSeek Harness, Claude Code | Native execution communicates over process pipes; it does not renew an App IPC file lease. DSH/Claude still create startup files and all bridges use shared persistence. |
| Antigravity App | Requests, results and leases cross a Sidecar/Hook file boundary. A sustained storage failure makes execution ownership uncertain and must fence the run. |
| Hermes Hook | Hub coordination uses HTTP and its own gateway lifecycle; it does not use the App file lease. This is not a guarantee about Hermes-internal storage. |
| Session state, workspace state and session catalog | Serialized atomic writes with bounded replacement retry. Background persistence failure is reported without cancelling native execution; memory state remains, but restart recovery may be stale. |
| Process registry | Atomic replacement, including synchronous shutdown writes, with bounded retry. Transient reads retry; unreadable or malformed registry data is an error, never an empty fleet. Unknown ownership/locks remain errors; do not start a duplicate process to hide them. |
| Media cache and Artifact snapshots (including Hermes Hook snapshots) | Retry publication of the already-downloaded/copied file with writer-owned temporary files, never replay the Agent task. Persistent failure fails that file delivery rather than claiming success. |

Shared online file publication retries `EPERM`, `EACCES` and `EBUSY` for up to
one second; permanent failures propagate immediately. Each writer owns a unique
temporary file and cleans it on failure. Existing targets remain valid until a
successful replacement. The shared async helper uses native rename so nested
library retries cannot silently exceed this budget. Offline profile-directory
migration/archive operations retain their explicit migration/rollback contracts;
they are not active-task lease renewal. These protections do not retry arbitrary
disk writes, bypass persistent permissions, guarantee crash durability, or make
the Hub ledger/SQLite/model provider infallible.

## Deployment Shape

`release/hub` builds every maintained adapter for the central deployment;
`release/worker` is the second-PC deployment that connects to that Hub without
starting another one. Separate bridge
processes still use distinct Feishu profiles and environments. The pilot
manifest describes launch/rollback commands; it does not install or log into
agents on the user's behalf.

The default distributed event source preserves the complete structured mention
list from any one receiving bridge, so `@World @Justice` creates both fan-out
dispatches without a fifth Feishu app. A silent coordinator remains an optional
single ordered event source for installations that already operate one; it
never runs a model or replies, and its credentials stay Git-ignored.

Whatever implementation evolves, these invariants remain: Feishu is the user
interface, the Hub is task truth, agents preserve their individual abilities,
context is projected by task and visibility, and visible wake-up must match
formal authorization.

Pilot keeps `all` as the default one-PC Hub-plus-local-Bots behavior and also
supports a main PC as the center with additional private-network workers.
Per-Agent credentials constrain caller identity, Artifact provider locators
express portable locations, and bounded backoff covers ordinary event-order
jitter. See the [distributed roadmap](./DISTRIBUTED_DEPLOYMENT_ROADMAP.md) for
automatic materialization, atomic claiming, and production hardening status.

Each Worker now maintains its own bounded topic state, source-linked summaries
and complete local records. See [Worker memory](./WORKER_MEMORY.md) for enablement,
budgets, maintenance, source recall and migration; the
[design contract](./plans/WORKER_TOPIC_MEMORY.md) defines deployment acceptance.
