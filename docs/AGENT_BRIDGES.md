# Agent Bridge Configuration

[Back to README](../README.md) | [中文](./AGENT_BRIDGES.zh-CN.md) |
[Collaboration design](./DESIGN.md) | [Windows operations](./WINDOWS_OPERATIONS.md)

## Branch Answer

For the central Hub computer, clone `release/hub`. It contains the maintained
Claude Code, Codex, Antigravity and DeepSeek Harness bridge paths, plus the
Hermes Hook and collaboration Hub. For a second computer that must not start a
Hub, clone `release/worker` and follow the Worker deployment guide. Develop on
the matching `develop/hub` or `develop/worker` branch; `archive/*` is for
rollback/history only.

## Shared Prerequisites

1. Windows, Git, Node.js 20.12+ and pnpm; Node.js 22+ is recommended for Harness.
2. Every local agent is installed and logged in through its own interactive flow.
3. One Feishu PersonalAgent app per bot.
4. One distinct `LARK_CHANNEL_HOME` or profile per bot.
5. `pnpm install` and `pnpm build` completed in this checkout.

Enable the bot capability and persistent-connection message event in each
Feishu app. App Secrets go to the local encrypted profile store, never scripts
or Git.

## Run Liveness And Progress

All maintained bridge adapters report privacy-safe activity heartbeats when
their underlying process emits a protocol event that has no user-visible text.
These heartbeats reset the common idle watchdog without exposing tool input,
tool output or model reasoning. A process that emits no real activity still
reaches the configured `runIdleTimeoutMinutes` deadline.

For runs lasting at least five minutes, the bridge reports a coarse status at
five-minute intervals: processing, tool still running, or waiting for the Agent
to return. Card and Markdown modes update their existing streamed reply;
final-output and COT modes send a short standalone status. This status is
elapsed-time and liveness information, not synthetic task completion or private
execution detail.

## Unattended Artifact Delivery

Every bridge-launched Agent runs as an unattended background worker. The bridge
sets `LARK_CHANNEL_UNATTENDED=1` and injects the same runtime contract into every
maintained Agent: create the requested artifact with non-interactive libraries
or command-line tools, validate it headlessly, and return it through Feishu (or
`collab-artifact.cmd publish` in a collaboration task).

Agents must not launch or automate WPS, Microsoft Office, file pickers, save
dialogs, or other interactive desktop applications. Office/WPS COM automation,
including `PowerPoint.Application`, `New-Object -ComObject`, and `win32com`, is
not a supported artifact path even when configured as hidden: the registered
COM server can still display a window or confirmation dialog in the user's
desktop session. If a reliable headless generator or validator is unavailable,
the Agent reports that missing capability instead of asking the user to finish
the task on the computer.

All maintained Agent paths receive the same Hub-generated collaboration
prompt. Historical files appear first as a bounded metadata catalog; a complete
path/locator record is supplied only when the current objective references that
Artifact. An Agent can run `collab-artifact.cmd resolve --task TASK --actor
AGENT --name "EXACT_NAME"` for one additional file, or `--list` when the catalog
is insufficient. Hermes does not build a separate full-history prompt.

`collab-artifact.cmd publish` owns the complete delivery path. If the current
private lark-channel workspace has lost its bot binding, the command repairs
that isolated workspace as `bot-only` and retries once before failing. Agents
must not substitute their native `.artifacts` staging directory or tell the
user to restart/doctor the Bridge unless this delivery command itself still
returns an exact error after the retry.

## Active-task text updates

Status: implemented on `develop/hub` and `develop/worker`. Release promotion and
real second-PC Feishu acceptance are separate steps; older release checkouts do
not acquire this capability merely by updating their Agent clients.

| Agent / transport | Supported | Native mechanism |
| --- | --- | --- |
| Codex app-server (default business calls) | Yes | Same thread/turn, `turn/steer` |
| DeepSeek Harness standard headless runner | Yes | Per-run Cordis bridge plugin calls the same Agent's `steer` |
| Antigravity App Sidecar | Yes | `agentapi send-message` to the bound conversation |
| MiniMax Code ACP | Yes | `mcode/session/steer` targets the active turn |
| Claude Code | No | Existing queue unchanged |
| Antigravity agy CLI | No | Existing one-shot transport unchanged |
| Hermes Hook | Outside this bridge feature | Native gateway behavior unchanged |

An authorized text-only follow-up in the same admitted chat/topic and logical
Agent instance updates the active run; no new process or shared cross-topic
session is created. Collaboration mode still requires that Agent's accepted Hub
dispatch. Updates are serialized and deduplicated by message ID. Final delegation
and result reporting use the latest dispatch. Superseded dispatches close as
failed without duplicate results or owner wake-ups. Already-running tools retain
their initial accepted dispatch environment until finalization; this feature does
not mutate OS permissions or introduce new authority.

Attachments, explicit sequencing (such as "做完…再…"), fanout assignments and Agent
consultation returns retain the queue. Slash commands keep their existing
handling. Messages arriving before the active handle exists or after completion
use ordinary scheduling. Native acknowledgement means admission, not guaranteed
model compliance or instant cancellation of shell/render/upload operations.
Missing/uncertain acknowledgement requests stopping the old run and reports
uncertainty; potentially accepted inputs are never silently retried.

Memory synthesis remains one-shot. Codex `ignoreUserConfig` integrations and
adapter `liveUpdates: false` use compatibility exec mode without steering. DSH
requires the standard headless runner and native Agent/status API; its temporary
plugin does not rewrite user profiles. Antigravity requires matching bridge,
Sidecar and Hook assets; updating only the Node bridge is insufficient. Its Stop
fence waits for a model invocation after the latest input before publishing the
final result. CLI mode does not inherit this capability.

References: [Codex app-server](https://learn.chatgpt.com/docs/app-server),
[Antigravity Sidecars](https://antigravity.google/docs/sidecars).
Native transport verification is not second-PC Feishu acceptance.

## MiniMax Code (Magician)

The `minimax-code` adapter is maintained on `develop/hub` and `develop/worker`.
The Windows integration was verified with MiniMax Code CLI 0.8.2 over ACP.
Install the official CLI with a Node.js version it supports, then sign in on
the machine that will execute the agent. On Windows, point the profile at
Node and the installed package's JavaScript entry so cancellation targets the
actual CLI process. The desktop app can stay open independently.

```powershell
# Point these at your local installation and choose private data/workspace paths.
$env:LARK_CHANNEL_HOME = 'C:\profiles\magician'
$env:LARK_CHANNEL_MINIMAX_BIN = (Get-Command node.exe).Source
$env:LARK_CHANNEL_MINIMAX_ENTRY = 'C:\tools\mcode\node_modules\@minimax-ai\code\cli.js'
$env:LARK_CHANNEL_MINIMAX_DATA_DIR = 'C:\profiles\magician\model'
$env:MINIMAX_DATA_DIR = $env:LARK_CHANNEL_MINIMAX_DATA_DIR
mcode login --region cn  # Use global for an international account.
node .\dist\cli.js profile create magician --agent minimax-code --workspace C:\workspaces\magician
```

Profile creation saves the executable and entry in `minimaxCode`. Keep
`LARK_CHANNEL_HOME` and `LARK_CHANNEL_MINIMAX_DATA_DIR` in the Pilot launch environment.
Without the data-dir override, the bridge uses `minimax-home` inside the profile.
Set `MINIMAX_DATA_DIR` to that same directory when signing in. Use a different
model data directory, bot app, profile and workspace for each bot.
[MiniMax Code installation and account guide](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/installation.md)

Add a Pilot entry with stable ID `magician`, display name `Magician` and launch
arguments `run --profile magician --agent minimax-code`. In `role: all`,
restart the central Hub to load the roster, then start Magician. Restart the
other affected local Bridges when idle so they load the same roster. To run on a
second PC, register Magician on the central Pilot with `runOnThisNode: false`,
export its own Hub credential, then configure it on the second PC with
`role: worker`. The Worker uses the central Hub URL and tenant key from that
export and starts its local Bridge. Install and log in to MiniMax Code locally
on that PC and bind the Magician Feishu app to a local encrypted profile. Only
one listener should use the Magician app at a time.

Match the other participating apps' bot capabilities, persistent message event,
group message observation and bot-to-bot delivery settings. Add Magician to
the target group and allow it on the Magician profile. The group still requires
a real mention when `requireMentionInGroup` is enabled. Collaboration inherits
Hub dispatch, context, delegation, worker topic memory and Artifact delivery
with the local bot-only Feishu profile.

| Capability | MiniMax Code |
| --- | --- |
| Normal follow-up and new topics | ACP resumes the native session for the same bridge scope and working directory. Collaboration turns that require fresh context use Hub context and the worker's topic memory. |
| Text while a turn is running | Eligible text updates use `mcode/session/steer`. Approval means the active native turn accepted the input. |
| Cancellation, streamed replies and images | ACP cancel, assistant text chunks, and PNG/JPEG/GIF/WebP image blocks. Files and tool calls use the standard bridge workspace and delivery paths. |
| Memory maintenance | A one-shot lightweight run has no tools or business-session reuse. |
| Interactive questionnaire and desktop session picker | The bridge supports ordinary chat questions and resume of the current scoped session. It has no Feishu UI for MiniMax's native questionnaires, terminal approvals, desktop or CLI session history picker. |
| Local tool access | Use `full` for both default and maximum. ACP currently rejects restricted workspace/read-only business runs because the bridge cannot map them to equivalent MiniMax sandbox guarantees. |

Release promotion and second-PC Feishu acceptance are tracked separately from
the automated Worker checks and the local CLI/Feishu smoke tests.

## Claude Code

```powershell
$env:LARK_CHANNEL_HOME = 'C:\feishu-profiles\claude'
node .\dist\cli.js run --profile claude --agent claude --workspace C:\workspaces\claude
```

## Codex

### Official SDK mode for conversations

Install Python 3.11 in a dedicated environment and run its Python with
`-m pip install openai-codex==0.179.0`. Set these two environment variables
only for the intended Codex worker in its local Pilot manifest.

- `LARK_CODEX_SDK_PYTHON` points to the environment's Python executable.
- `LARK_CODEX_SDK_ENTRY` points to the absolute path of `adapters/codex-sdk/run.py`.

Use an absolute Codex executable path or a launcher on PATH. Set these variables in each bot’s own launch environment.

Restart the idle worker. The [official SDK](https://developers.openai.com/codex/sdk/)
starts App Server with the configured Codex executable and existing login,
sandbox, workspace and tool environment. This requires the normal live
transport with user config enabled. Each request gets a separate SDK process.
A matching session catalog entry resumes the native thread, including after
restart. A new topic, workspace or policy uses a distinct binding. Check
`session/fresh` then `session/resume` on consecutive turns. A failed turn
is never automatically replayed. Remove both variables and restart to revert.
Keep the worker memory database and session catalog in place.

Any Feishu bot using Codex can opt in independently. Keep each bot’s Feishu profile, workspace and session catalog separate. A topic has its own conversation. A group without topics uses the group itself. Routed messages receive a Typing reaction before queueing to acknowledge receipt. The bridge removes it when processing ends.

### CLI configuration

```powershell
$env:LARK_CHANNEL_HOME = 'C:\feishu-profiles\codex'
$env:LARK_CHANNEL_CODEX_BIN = 'C:\path\to\codex.cmd'
node .\dist\cli.js run --profile codex --agent codex --workspace C:\workspaces\codex
```

## Google Antigravity

The App Sidecar follows the App's configured Orchestrator and Executor on each
new business conversation when both roles are selected. The standalone `agy`
transport uses its own CLI settings and model overrides.

Two explicit transports are supported: the existing agy CLI and the App Sidecar.
For execution in an already signed-in desktop project, use the
[App Worker guide](./ANTIGRAVITY_DESKTOP.md). Desktop mode never falls back to CLI.
The following commands describe CLI mode.

Complete the `agy` login in a visible interactive PowerShell first.

```powershell
$env:LARK_CHANNEL_HOME = 'C:\feishu-profiles\antigravity'
$env:LARK_CHANNEL_ANTIGRAVITY_BIN = "$env:LOCALAPPDATA\agy\bin\agy.exe"
node .\dist\cli.js run --profile antigravity --agent antigravity --workspace C:\workspaces\antigravity
```

The CLI transport uses the `agy` protocol; it never substitutes another Agent.
The default `agy --print` wait ceiling is 60 minutes. It is a leaked-process
safety limit rather than a normal task duration, and can be overridden through
`antigravity.printTimeout`. Because Antigravity does not provide dependable
incremental text while researching or building documents, the bridge sends the
final answer once as a normal reply instead of opening a markdown stream. It
does not post a synthetic acknowledgement at intake; a long run uses the common
five-minute liveness status described above.

## DeepSeek Harness

DeepSeek Harness has its own `deepseek-harness` agent kind and adapter. The
entry path is configuration for that adapter, not a mode switch on Antigravity.

Do not add an older DeepSeek or Antigravity bridge `bin` directory to this
Agent's `PATH`. The Pilot supplies one identity-neutral command directory after
all manifest environment overrides, and the adapter passes the current
profile's explicit lark-channel context. On startup, lark-cli binding is
accepted only when the current App is present in this profile's private target
file; a zero exit code that wrote another profile is a failed preflight.

```powershell
.\scripts\bootstrap-deepseek-bridge.ps1
.\scripts\setup-deepseek-feishu.ps1
.\scripts\start-deepseek-bridge-service.ps1
```

The bootstrap clones and builds Harness under `vendor\deepseek-harness`. To use
an existing checkout:

```powershell
$env:DEEPSEEK_HARNESS_ROOT = 'D:\src\deepseek-harness'
.\scripts\bootstrap-deepseek-bridge.ps1 -SkipHarness
.\scripts\setup-deepseek-feishu.ps1
```

The adapter runs Node with the built `apps\cli\lib\bin.js` entry and the
headless profile. Prompts are carried over stdin so long topics never depend on
the Windows command-line limit. For entries exporting `runCli`, the bootstrap
calls it explicitly after import; older self-starting entries remain supported.
An empty response is a failed run even when the process exits with code zero.
Harness produces its answer as a final batch
rather than a dependable incremental stream. The bridge posts that completed
answer once as a normal topic reply and does not open an empty markdown stream
or post a synthetic intake acknowledgement. A long run still uses the common
five-minute liveness status.

## Hermes

This project does not install, update or reinstall Hermes. Collaboration copies
only `adapters\hermes\HOOK.yaml` and `handler.py` into the explicitly configured
`HERMES_HOME\hooks\feishu-collaboration-hub`. Stop removes only that Hook.

Point the manifest launch command at the existing Hermes venv and
`python.exe -m hermes_cli.main gateway run`.

The Hook executes a human group message only when Hermes was actually mentioned.
Ordinary groups and topics use the same Hub protocol. The compatible gateway
copy needs the passive admission bridge in `adapters/hermes/gateway-run.patch`:
after group authorization and before mention filtering, it invokes
`message:observed` without a session/model/reaction. Keep native mention gating
enabled. This does not change the original Hermes install, credentials or model
settings. Gateway copies must be checked for compatibility before applying the
patch; a Hook alone cannot recover messages discarded by its host or Feishu.
For bot-originated messages it additionally requires a pending Hub dispatch for
the same conversation. During an authorized run Hermes receives the current agent
directory and the same Bridge-owned collaboration-marker contract as
the Node bridges: `reply` continues the group conversation without moving work
ownership. The Hook
acks the dispatch as accepted, then records and completes or fails that exact
dispatch when the run ends.

For a shared collaboration group, use Hermes's group-chat boundary rather than
a per-person allowlist: set `FEISHU_GROUP_POLICY=open`, keep
`FEISHU_ALLOWED_USERS` empty, and set `FEISHU_GROUP_ALLOWED_CHATS` to the
approved Feishu `oc_...` chat IDs. All members of those groups can then
@mention Fool; messages from other groups and direct messages remain outside
that authorization grant. This requires the installed Hermes Feishu adapter to
provide `FEISHU_GROUP_ALLOWED_CHATS` support.

## Collaboration Manifest

Run `Setup-CollabPilot.ps1`, then edit `.runtime\pilot.local.json`. Each enabled
entry needs a stable identity, a real launch command, working directory and
profile-specific environment. `original.stop/start` is optional rollback
orchestration; only Hermes needs `hermesHook`.

DeepSeek example:

```json
{
  "id": "chariot",
  "displayName": "Chariot",
  "aliases": ["deepseek"],
  "enabled": true,
  "launch": {
    "filePath": "node.exe",
    "arguments": [
      "${REPO_ROOT}\\dist\\cli.js", "run",
      "--profile", "deepseek", "--agent", "deepseek-harness",
      "--workspace", "C:\\workspaces\\deepseek"
    ],
    "workingDirectory": "C:\\workspaces\\deepseek",
    "environment": {
      "LARK_CHANNEL_HOME": "C:\\feishu-profiles\\deepseek",
      "LARK_CHANNEL_NODE_BIN": "node.exe",
      "LARK_CHANNEL_DEEPSEEK_HARNESS_ENTRY": "D:\\src\\deepseek-harness\\apps\\cli\\lib\\bin.js"
    }
  }
}
```

Validate with `Test-CollabPilotConfig.ps1`; then start the group. See
[Windows operations](./WINDOWS_OPERATIONS.md) for every field and rollback.

Worker-local memory and host-specific skills: [operations](./WORKER_MEMORY.md).
