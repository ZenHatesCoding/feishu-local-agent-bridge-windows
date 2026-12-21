# Feishu Local Agent Bridge for Windows

Connect Claude Code, Codex, Google Antigravity, DeepSeek Harness, MiniMax Code and Hermes to
Feishu/Lark, either as independent bots or as a team collaborating in any admitted group or topic.

[中文说明](./README.zh.md)

**LAN development · develop/lan** — [LAN workbench, center and Workers](./docs/plans/LAN_COLLABORATION.md) share the 0.6.0 bridge code. The LAN runner supports Codex, Claude and simulation. Use separate deployment credentials, ports and data. The Feishu release instructions below apply only to Feishu.

**Development update** · The Feishu bridge acknowledges routed messages before queueing. Any Codex bot can opt into [official SDK mode](./docs/AGENT_BRIDGES.md) to resume topic conversations across restarts. Other memory-enabled Workers retain [on-demand history consolidation](./docs/WORKER_MEMORY.md).

## 0.6.0 · 2026-12-15

Pin the Hub with `v0.6.0` and a separate Worker with `v0.6.0-worker`.
A single PC needs only the Hub distribution. The Worker distribution connects to an existing Hub.

- Since the previous deployment branches, admitted groups retain observations even when a bot is not addressed. A mention of another bot does not wake this one. Worker memory keeps the original records available for retrieval.
- Since 0.5.0, Antigravity supports the desktop App sidecar and follows App Orchestrator settings. App and CLI workers now schedule automatic summaries only after their own runs, for that conversation alone. Pending batches wait for the next run there.
- MiniMax Code joins the supported agents. Supported transports can receive corrections during a run. Delivery depends on the adapter. This release also improves recovery from Windows file contention and handles multiple collaboration markers in one reply.

**Upgrade.** Save your local deployment configuration, update the matching branch, run `pnpm install --frozen-lockfile` and `pnpm build`, then restart the affected services. For App installations, follow the [sidecar instructions](./docs/ANTIGRAVITY_DESKTOP.md). Keep credentials, workspaces and runtime data on their original machines. To roll back this distribution, restore build `371bb02` and its matching configuration. Live two-PC Feishu acceptance for this pair remains pending.

### Version archive

The four Feishu branches `develop/hub`, `develop/worker`, `release/hub` and `release/worker` cover development and deployment. LAN development continues on `develop/lan` from the original `codex/lan-collaboration` branch. Before advancing a deployment branch, preserve its exact previous commit under `archive/<role>/v<version>`. Keep these snapshots fixed.

| Version | Hub | Worker |
| --- | --- | --- |
| 0.4.1 deployment | `archive/hub/v0.4.1` | `archive/worker/v0.4.1` |
| 0.5.0 memory milestone | `archive/hub/v0.5.0` | `archive/worker/v0.5.0` |

The 0.5.0 pair records the Hub tag and the matching Worker development snapshot. Deployment branches advanced directly from 0.4.1 to 0.6.0. The earlier unified build is at `archive/unified/v0.4.1`.

## One Recommended Install

For a Hub deployment, clone **`release/hub`**. It contains
contains all maintained bridge adapters, DeepSeek Harness setup scripts, the
collaboration Hub, shared-file support and Windows process management.

```powershell
git clone --branch release/hub --single-branch https://github.com/ZenHatesCoding/feishu-local-agent-bridge-windows.git `
  C:\feishu-local-agent-bridge
```

## Branch Roles

The `release/*` branches are deployment baselines and `develop/*` branches are
their corresponding work lines. Use `archive/*` for rollback or historical reference.

| Branch | Role | Policy |
| --- | --- | --- |
| `release/hub` | Stable central Hub deployment | **Use for a Hub installation** |
| `develop/hub` | Hub protocol and conversation-semantics development | Merge into `release/hub` after protocol tests pass |
| `release/worker` | Stable second-PC Worker deployment; the Worker does not start a Hub | Use after the real second-PC Feishu check passes |
| `develop/worker` | Second-PC Worker deployment development | Merge into `release/worker` after that acceptance check |
| `develop/lan` | Independent LAN collaboration development | Keep deployment and data separate |
| `archive/*` | Frozen milestones and earlier standalone packages | Rollback/history only |

The same checkout can build all bridge runtimes. Each bot still needs its own
Feishu app/profile and local agent login. Hermes stays in its existing install
and connects through the removable project Hook.

Exact setup for each agent: [Agent bridge guide](./docs/AGENT_BRIDGES.md).

## Supported Agents

| Agent | Bridge mode in this branch | Local prerequisite |
| --- | --- | --- |
| Claude Code | Native `claude` adapter | Installed and logged-in `claude` CLI |
| Codex | Native `codex` adapter | Installed and logged-in Codex CLI |
| Google Antigravity | `antigravity`: App Sidecar or agy CLI | Signed-in App project or interactive `agy` login |
| DeepSeek Harness | Independent `deepseek-harness` adapter | Node.js 22+ and built Harness CLI |
| MiniMax Code | `minimax-code` (ACP) | Signed-in MCode CLI. See [Magician setup](./docs/AGENT_BRIDGES.md#minimax-code-magician). |
| Hermes | Isolated collaboration Hook | Existing Hermes installation; never reinstalled |

## Independent Or Collaborative

**Independent bridge:** one Feishu app talks to one local agent and keeps its
own profile, sessions, workspaces and credentials.

**Collaborative group:** several bots join one group. One Feishu topic is one
conversation. Agents and people can reply to one another in that topic; when a
message transfers or requests work, it carries explicit work semantics. The
next agent receives authorized conclusions and durable shared files without
receiving private reasoning or unrelated history.

The design soul is **share task state, not model mind-state**. A real Feishu `@`
is the visible wake-up signal; a Hub attention grant (`dispatch`) authorizes
the corresponding run. Both must exist for an agent-to-agent reply, preventing
accidental fanout and wake-up loops. Ownership changes only for explicit work
actions such as `handoff` and `ask`.

Read [collaboration design](./docs/DESIGN.md) and the
[product north star](./docs/PRODUCT_VISION.md) before changing this protocol.

## Documentation

| Question | English | 中文 |
| --- | --- | --- |
| What are Hub, Pilot and dispatch? | [Concepts](./docs/COLLABORATION_CONCEPTS.md) | [概念入门](./docs/COLLABORATION_CONCEPTS.zh-CN.md) |
| How do I configure each agent bridge? | [Agent bridges](./docs/AGENT_BRIDGES.md) | [Agent 桥接](./docs/AGENT_BRIDGES.zh-CN.md) |
| What experience must the project preserve? | [Product vision](./docs/PRODUCT_VISION.md) | [产品目标](./docs/PRODUCT_VISION.zh-CN.md) |
| How do context, routing and files work? | [Design](./docs/DESIGN.md) | [设计原理](./docs/DESIGN.zh-CN.md) |
| How does each Worker retain bounded topic memory? | [Worker memory](./docs/WORKER_MEMORY.md) | [Worker 话题记忆](./docs/WORKER_MEMORY.zh-CN.md) |
| How do I deploy and operate the group? | [Windows operations](./docs/WINDOWS_OPERATIONS.md) | [Windows 运维](./docs/WINDOWS_OPERATIONS.zh-CN.md) |
| How do computers connect securely, and what is Tailscale? | [Networking](./docs/NETWORKING.md) | [多电脑联网](./docs/NETWORKING.zh-CN.md) |
| Can Bots run on different computers? | [Distributed roadmap](./docs/DISTRIBUTED_DEPLOYMENT_ROADMAP.md) | [跨电脑路线图](./docs/DISTRIBUTED_DEPLOYMENT_ROADMAP.zh-CN.md) |
| What are the common Pilot commands? | [Pilot script summary](./scripts/collab-pilot/README.md) | [Pilot 脚本速查](./scripts/collab-pilot/README.zh-CN.md) |

This README is the human entry point; coding agents start at
[AGENTS.md](./AGENTS.md). Every maintained detailed document links back here
and to its language counterpart.

LAN deployment design: [LAN collaboration plan](./docs/plans/LAN_COLLABORATION.md).

## Build Once

```powershell
Set-Location C:\feishu-local-agent-bridge
corepack enable
pnpm install
pnpm build
```

Start one independent Claude, Codex or Antigravity bridge with a dedicated
profile:

```powershell
node .\dist\cli.js run --profile codex --agent codex --workspace C:\workspaces\codex
node .\dist\cli.js run --profile claude --agent claude --workspace C:\workspaces\claude
node .\dist\cli.js run --profile antigravity --agent antigravity --workspace C:\workspaces\antigravity
```

Prepare and bind DeepSeek Harness from the same checkout:

```powershell
.\scripts\bootstrap-deepseek-bridge.ps1
.\scripts\setup-deepseek-feishu.ps1
.\scripts\start-deepseek-bridge-service.ps1
```

## Start A Collaborative Group

```powershell
.\scripts\collab-pilot\Setup-CollabPilot.ps1
notepad .\.runtime\pilot.local.json
.\scripts\collab-pilot\Test-CollabPilotConfig.ps1
.\scripts\collab-pilot\Start-CollabPilot.ps1
```

The repository deploys the Hub, protocol, bridge code and process management.
You provide each agent installation/login, Feishu app/profile, launch command,
workspace and model settings. See [Windows operations](./docs/WINDOWS_OPERATIONS.md)
before editing the manifest.

## Runtime Reference

Each profile can run as a per-profile service. Windows uses Task Scheduler and
a `.cmd` launcher. Useful commands:

```text
lark-channel-bridge start --profile <name>
lark-channel-bridge status --profile <name>
lark-channel-bridge stop --profile <name>
lark-channel-bridge profile export <name>
lark-channel-bridge profile export <name> --include-secrets --yes
lark-channel-bridge profile remove <name>
lark-channel-bridge profile remove <name> --purge --yes
```

Feishu commands include `/status`, `/config`, `/cd`, `/ws`, `/resume`, `/stop`,
`/doctor`, `/invite user`, `/remove user`, `/invite group`, `/remove group` and
`/invite all group`.

Cloud-doc comments are document-scoped and follow document permissions. Chat
access is private by default. The profile-local lark-cli directory keeps each
bot's authorization separate; the lark-cli identity policy defaults to
`bot-only`.

Workspaces use `workspaces.default`. Canonical permission configuration is:

```json
{
  "permissions": {
    "defaultAccess": "full",
    "maxAccess": "full"
  }
}
```

The legacy `sandbox` setting is read for migration only.

## Safety

- Profile state and App Secrets remain local and Git-ignored.
- The Hub listens on `127.0.0.1` by default.
- Pilot preserves one-PC Hub-plus-all-Bots operation and also supports remote
  workers with per-Agent authentication over a private network. Automatic
  artifact retrieval is tracked in the
  [distributed roadmap](./docs/DISTRIBUTED_DEPLOYMENT_ROADMAP.md).
- Collaboration visibility is protocol isolation, not OS isolation.
- Hermes is not reinstalled or upgraded; only the named Hook is added/removed.
- `Stop-CollabPilot.ps1 -RestoreOriginals` restores configured independent
  bridge launchers without deleting shared task artifacts.

## Development

```powershell
pnpm test
pnpm typecheck
pnpm build
```

Based on [`zarazhangrui/lark-coding-agent-bridge`](https://github.com/zarazhangrui/lark-coding-agent-bridge)
and distributed under the original [MIT license](./LICENSE).
