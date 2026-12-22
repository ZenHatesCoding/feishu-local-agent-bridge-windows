# Worker Topic Memory: Usage and Operations

[Project README](../README.md) | [中文](./WORKER_MEMORY.zh-CN.md) |
[Design and acceptance contract](./plans/WORKER_TOPIC_MEMORY.md) | [Windows operations](./WINDOWS_OPERATIONS.md)

## Capability and boundaries

In Codex SDK mode the native thread carries the conversation. The Worker adds local state and recent source records, including observed group messages. It skips synchronous synthesis and summary injection. Bound history pages cover earlier originals, including previously summarized records, up to the input fence. Native context compaction can still omit details. Recover missing originals before relying on them.

Each logical bot instance owns a SQLite ledger, current task state, historical
summaries and source links. Feishu topics span fresh model sessions; model, name
and cwd do not define identity. The Hub neither synthesizes nor stores local
memory and grants no colocated-Worker filesystem privileges.

Implemented mechanisms include automatic loading, optional checkpoints, on-demand
consolidation, hierarchical provenance, expansion, cumulative retrieval,
pinned constraints, parked work, retries, revisions and legacy import. Local
automation and host verification do not constitute second-machine Feishu acceptance;
older Workers must update to the same code version.

Complete means permitted observations, not every group message. Undelivered and
unattributed historical records remain unknown. Private reasoning and credentials
are not collected as task memory.

### Deliverables and original records

The Hub lists the five most recent visible deliverables by name and ID. Resolve other versions on demand with the current task's `collab-artifact.cmd resolve` command. Use portable locators across machines. Local paths belong to their own node. Attachments retain metadata. Workers project prior agent replies of at least 2048 UTF-8 bytes as local file references. Originals remain available on demand. Human requests and corrections are exempt from this substitution.

Codex SDK deduplicates by topic and native thread. Only successful turns confirm input and response delivery. New passive messages remain eligible for later input. The bridge sets Codex auto-compaction to 96000 tokens and the individual tool result history budget to 4096 tokens by default. Override them per worker with `LARK_CODEX_AUTO_COMPACT_TOKENS` and `LARK_CODEX_TOOL_OUTPUT_TOKENS`. Native compaction cannot guarantee eviction of specific previews. Inspect relevant pages while editing and verify affected layouts and the final deck.

Update the Hub and each Worker node, then restart the affected services after active turns finish. A Hub update alone leaves remote memory handling unchanged. Keep existing history and threads. To verify rollout, revise a document twice in one topic and check that the earlier version can be retrieved by reference and the latest correction still applies. Selective reads and preview reuse depend on the agent. This change adds no usage monitoring.

## Enablement and configuration

Pilot enables local memory by default. all/worker share the same implementation;
Worker memory never starts a Hub. Roots are `<pilot-state>/worker-memory/<agent-id>`;
new JSONL journals are per-instance and the old shared ledger remains unchanged.
Standalone bridges opt in with LARK_MEMORY_ENABLED=1; LARK_MEMORY_ROOT overrides
the profile-derived root.

Roots contain identity.json, memory.sqlite, blobs, host skills, bindings and jobs.
Do not share roots across bots. Preserve identity for a move; use a new root for a
new bot. Keep runtime state out of Git.

Optional global/per-agent Pilot configuration:

```json
{
  "memory": {
    "enabled": true,
    "maxMemoryTokens": 12000,
    "maintenance": { "backgroundEnabled": true }
  }
}
```

All Workers record passive messages and results without invoking a model. When
a run starts, freeze the observation sequence for this conversation. Use a
contiguous summary prefix and every subsequent whole record, excluding input
already supplied separately. If that fits, no synthesis runs. Otherwise compact
older records or merge adjacent summaries, then rebuild the packet. New arrivals
belong to subsequent input. There is no idle scan or post-result model call.

The allowed total is 4000–128000 UTF-8 bytes including wrappers and reserved
retrieval. The default is 12000. The legacy setting `backgroundEnabled: false`
disables automatic synthesis. The default limit remains eight persisted model
calls per hour, one structural repair per job and failure backoff from five
minutes to six hours. Only a later request can trigger automatic retries.

If synthesis is unavailable or insufficient, `historySelection.overflow` gives
the exact interval outside the packet. Read `lark-channel-bridge memory history` only when missing evidence is needed. Stop once it is found. Each page advances a single pass through this run's interval only.
This input continuation is separate from optional search and expansion budgets.
It never advances summary coverage. A failed read cannot justify claiming that
the agent has seen all the records.

Maintenance uses small, whole source batches; it never truncates a source to
pretend coverage. Unchanged pinned state is retained by code; a model may omit
it. Changes still require new human evidence and pass the strict checkpoint
validator. Harness maintenance reads only the final JSON result, not reasoning
or tool events; provider reasoning is excluded from maintenance errors.
Harness workers can set `LARK_MEMORY_HARNESS_PATCH` to their own local Cordis
patch file. It is passed through the host's official `--patch` option only for
maintenance, so a deployment can select a fast, non-thinking configuration
without changing business sessions. Configure the provider's supported thinking
wire format and model capabilities together; an `off` label alone may only
omit a parameter and leave provider-default thinking enabled. Keep local
endpoints and credential references in ignored deployment files.

## Agent tools

The same bounded memory applies to ordinary groups and topics. Ordinary-group
scope is the chat ID; topic scope is `chatId:threadId`. Passive admitted messages
are recorded before reply gating. Receiving only mention events leaves a real
coverage gap that local storage or summarization cannot reconstruct.

Every run receives worker_topic_memory containing state, selected recent records,
summaries, source IDs, parked counts and coverage. Host-specific SKILL.md assets
live in the Worker root and their path is provided. Minimal rules are always
injected. Global user instructions and native memory are not overwritten.

```text
lark-channel-bridge memory read
lark-channel-bridge memory search --query "report length"
lark-channel-bridge memory inspect --id <source-id>
lark-channel-bridge memory expand --id <source-id> --offset 0
lark-channel-bridge memory checkpoint --file candidate.json
```

Node inherits the run binding. Hermes adds the Hook-provided --binding file to
each command rather than racing over a global environment binding. Bound Node
local-context read/search calls forward to the same controlled views. Search
returns cards before expansion; pagination/cumulative budgets survive subprocesses.
Long originals are bounded parts with a complete text blob.

Checkpoints are optional for important corrections, not a per-turn delivery step.
Automatic ingestion/result capture and on-demand maintenance own persistence.
Never advance a checkpoint past unread history. Checkpoint structure:

```json
{
  "baseRevision": 1,
  "through": 4,
  "items": [{
    "itemId": "report-length", "kind": "constraint", "text": "Three-page report",
    "status": "active", "sourceRefs": ["<actual-event-id>"],
    "evidenceLevel": "human-explicit", "pinned": true
  }],
  "summary": "User explicitly corrected the page count; originals remain available."
}
```

Source IDs must exist; advancing coverage requires a summary. Revisions, sources,
budgets and pins are checked. User decisions, agent claims and tool observations
have separate provenance. Changing/revoking pins requires new user evidence.
Dropped unfinished todos become searchable parked entries, not completed work.

## Failure and host boundaries

Empty/malformed output, fabricated sources, encoding damage, stale versions and
overflow reject publication rather than substituting truncation. Maintenance data
never enters Feishu/Hub action parsing. Claude/Hermes disable tools; Codex uses a
read-only sandbox; agy/Harness retain host permission boundaries, not OS-isolation
guarantees. Maintenance omits collaboration credentials and business Bridge prompts.

Consolidation debt or an exhausted maintenance quota does not block an accepted
business run. Unexpanded history is explicit, not a fabricated complete summary.
The agent retrieves relevant omitted evidence and pauses only a judgment that
actually depends on unavailable history. Invalid critical state or storage/binding
failure still fails explicitly; this is not a bypass of scope or evidence checks.
Native tool loops and session compression remain host responsibilities.

## Diagnosis, migration and recovery

Run administration outside a bound agent shell:

```powershell
node .\dist\cli.js memory status --root <instance-root> --owner <agent-id> --tenant <tenant-key>
node .\dist\cli.js memory doctor --root <instance-root> --owner <agent-id> --tenant <tenant-key> --scope <chat:thread>
node .\dist\cli.js memory migrate --root <instance-root> --owner <agent-id> --tenant <tenant-key> --file <legacy.jsonl>
node .\dist\cli.js memory export --root <instance-root> --owner <agent-id> --tenant <tenant-key> --scope <chat:thread> --file <new-export.jsonl>
node .\dist\cli.js memory backup --root <instance-root> --owner <agent-id> --tenant <tenant-key> --file <new-snapshot.sqlite>
node .\dist\cli.js memory rollback --root <instance-root> --owner <agent-id> --tenant <tenant-key> --scope <chat:thread> --revision 0
```

Status reports coverage, revisions, error/backoff, parked work and
legacyUnattributed, not content/credentials. Private jobs retain maintenance inputs
and candidates for diagnosis.

Default imports accept attributable records only; unknown rows remain in the old
file and are counted. Use --confirmed-owner only after confirming ownership and
visibility, never infer these from a shared directory. Reimport is idempotent;
damaged rows do not become facts.

Rollback creates a new revision, retaining originals and Hub ownership. Revision
zero clears derived state for rebuilding. Database backup uses a consistent SQLite
snapshot; a complete move also retains identity and blobs.

```powershell
.\scripts\collab-pilot\Restart-CollabAgent.ps1 -Agent <agent-id>
```

This restarts the real instance. Hermes stops the configured detached gateway,
confirms exit, installs the Hook and starts again instead of keeping old Python
modules loaded. No reinstall/login reset/native-memory replacement occurs.
Disable memory and restart to restore local-context behavior while retaining data.
Node 22.13+ uses built-in SQLite; Node 20 requires the pinned optional better-sqlite3
driver installed successfully.
