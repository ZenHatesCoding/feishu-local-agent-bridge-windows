# Antigravity App Worker

[Project README](../README.md) | [Agent bridges](./AGENT_BRIDGES.md) | [中文](./ANTIGRAVITY_DESKTOP.zh-CN.md)

The desktop transport executes authorized Feishu work in an existing Antigravity
App project. It uses the official App Sidecar, agentapi and lifecycle Hooks.
It does not spawn agy for either business work or topic-memory synthesis.
The App must be installed, signed in and running in the current user session.
Closing the App makes this Worker unavailable; there is no implicit CLI fallback.

## Install

Create or select a dedicated App project containing the Worker's workspace.
Use its existing ID from the App configuration under ~/.gemini/config/projects.
Keep each bot's bridge profile, Sidecar ID, project binding and runtime root separate.

```powershell
.\scripts\collab-pilot\Install-AntigravityDesktopSidecar.ps1 `
  -SidecarId <unique-worker-sidecar> `
  -ProjectId <existing-app-project-id> `
  -WorkspaceRoot C:\worker\workspace `
  -DesktopRoot C:\worker\runtime\desktop
```

The installer copies host assets into DesktopRoot/host, adds one named Sidecar
and one named Hook definition, and saves backups. Existing configuration and
other hooks are preserved. It does not restart the App or change its login,
model selection, native memory or permission policy. Assets use Node.js, and
Windows Hooks invoke PowerShell without opening visible windows.

Configure these variables in the selected Pilot agent's launch.environment:

```json
{
  "LARK_CHANNEL_ANTIGRAVITY_TRANSPORT": "desktop",
  "LARK_ANTIGRAVITY_DESKTOP_ROOT": "C:\\worker\\runtime\\desktop"
}
```

For standalone launches, alternatively set antigravity.transport to desktop and antigravity.desktopRoot
in the bridge profile. The agentKind remains antigravity. Wait for a fresh
DesktopRoot/heartbeat.json, build the bridge, then restart only this Worker.
IPC read/parse failures end the affected run with an explicit error. Lease-write
failures are contained inside the timer, stop renewal and fence the run; they
do not become unhandled exceptions that crash the entire bridge. If writing a
cancellation file also fails, the Sidecar's lease-expiry boundary still applies.
When both roles are selected under App Settings > Models > Orchestrator
Settings, the Sidecar follows them by default. Each new business conversation
reads the latest selections and submits one prompt. The App hands work from the
planner to the executor when needed. A settings change applies to the next
conversation without a Worker restart.

If either role is unset, the App's ordinary agentapi model selection applies.
Use the installer's `-FollowAppOrchestrator` switch to require both roles and
surface a configuration error if one is missing. Use
`-FollowAppOrchestrator:$false` to use ordinary model selection for that
Sidecar, or `-BusinessModel <id>` to choose a specific standalone model.
`-BusinessModel ''` restores automatic selection. Reinstalling without these
options preserves the existing Sidecar choice. Per-run CLI model overrides
are rejected.
Memory synthesis alone uses the agentapi flash_lite tier by default to avoid inheriting
a slow business-model setting. The installer accepts MemoryModel=flash_lite/flash/pro.
CLI project, print timeout and skip-permission flags do not control App execution.

## Execution and boundaries

Each bridge run creates one new App conversation with a private random binding.
In Orchestrator mode the Sidecar uses the authenticated local App API and
records the Hook binding before submitting the first prompt.
The Sidecar accepts work only within its configured project workspace (memory
synthesis is data-only and denies every tool). The current Hub dispatch and
memory binding remain per-run. The deterministic Hub protocol is unchanged.

Named Hooks match only bound conversations. Unrelated App conversations retain
their normal policies. Authorized run_command calls use a wrapper that reads
the private run environment; credentials are not embedded in tool arguments.
The wrapper preserves cwd within the project and forwards the selected bot's
profile and collaboration commands. It uses non-interactive PowerShell on Windows.
Interactive question/permission tools are denied for these unattended runs;
the agent must return missing information or approval requirements in its final answer.

Only public PLANNER_RESPONSE text is returned after a successful, fully idle Stop
event. Tool/model lifecycle events produce coarse activity. Reasoning, tool
arguments, unrelated sessions and client authentication tokens are not exported.
Heartbeat freshness is availability, not fabricated agent progress.
The Sidecar exits when its original App language-server parent no longer exists.
This prevents an orphan left by an App update from publishing a competing
heartbeat or claiming new work with an obsolete client address. When diagnosing
an update, verify one live-parent Sidecar for this Worker and actual tool execution;
a fresh heartbeat alone does not prove that the client API is reachable.

Cancellation fences replies, denies further tools and terminates verified
wrapper-owned Windows process trees. PostInvocation terminates a cancelled loop.
An already-issued native model request may finish before that Hook runs; this
does not claim immediate server-request abortion. The App itself is never killed.
Completed conversations cannot reuse an old dispatch's environment for new tools.

Sidecar restarts preserve conversation bindings and do not resubmit accepted
work. A crash during submission with no confirmed binding fails as uncertain,
rather than risking duplicate execution. Bridge lease expiry prevents abandoned
runs from continuing tools. Client disconnects fail explicitly.

## Operations and rollback

IPC JSON publication uses a unique temporary file and atomic replacement. The
bridge, Sidecar and Hooks retry replacement for up to one second on `EPERM`,
`EACCES` or `EBUSY`: Windows readers can briefly deny deletion/replacement even
when ordinary reads succeed. The old JSON stays intact during retries. Other
errors, or contention beyond that bound, still fail closed and expire/cancel the
run; retrying a file replacement never resubmits an Agent request. Deploy both
the bridge and Sidecar/Hook assets to apply this protection.

Live text updates use `agentapi send-message` on the existing bound conversation.
Requests and acknowledgements are private per-run IPC, nonce-bound and serialized.
A Stop fence requires a post-update model invocation before final publication.
Admission does not instantly cancel tools. Install matching Sidecar and Hook assets
and restart only the named Sidecar; do not reset login or replay accepted work.
See the [Agent transport support matrix](./AGENT_BRIDGES.md).

DesktopRoot contains private requests, bindings, lifecycle events and results.
Keep it out of Git and use the Worker's OS account/ACLs. Do not publish raw App
logs or request files: they can contain credentials or sensitive task data.

For rollback, stop this Worker, remove the desktop transport selection (both
profile and environment if set), then restart with the existing CLI configuration.
Disable only this named Sidecar and Hook if removing the integration; retain
runtime state and native conversations. CLI proxies are initialized after per-agent
environment removal, avoiding accidental deletion of the newly initialized proxy.

Validation must distinguish isolated App tests from real Feishu acceptance and
second-PC acceptance. Test result delivery, tool environment, cancellation,
Sidecar recovery, memory synthesis and unrelated-session isolation before rollout.

Official interfaces: [Sidecars](https://antigravity.google/docs/sidecars/),
[Hooks](https://antigravity.google/docs/hooks/),
[CLI headless](https://antigravity.google/docs/cli/headless/).
