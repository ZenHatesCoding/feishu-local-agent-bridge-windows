# Windows 飞书本地 Agent 桥接

把 Claude Code、Codex、Google Antigravity、DeepSeek Harness、MiniMax Code 和 Hermes 接入
飞书/Lark，可以各自作为独立机器人，也可以在任何获准群聊或话题里像团队一样协作。

[English README](./README.md)

**局域网开发分支 develop/lan** · [工作台、中心与 Worker](./docs/plans/LAN_COLLABORATION.zh-CN.md) 已同步 0.6.0 共享代码。LAN 执行器支持 Codex、Claude 和模拟运行。部署时单独配置凭据、端口和数据目录。下文飞书发布步骤仅适用于飞书。

**开发版** · 飞书消息通过路由后立即添加回执。任何 Codex Bot 都可单独启用[官方 SDK 对话模式](./docs/AGENT_BRIDGES.zh-CN.md)，重启后按话题续聊。其他默认开启记忆的 Worker 继续[按需整理历史](./docs/WORKER_MEMORY.zh-CN.md)。

## 0.6.0 · 2026-12-15

Hub 对应标签 `v0.6.0`，独立 Worker 对应 `v0.6.0-worker`。单机只需安装 Hub 版。Worker 版连接已有 Hub。

- 相比上一版部署分支，所有获准群聊都会保留旁听记录。只 @ 其他机器人时，当前机器人不会被唤醒。Worker 可按需检索原始记录。
- 相比 0.5.0，Antigravity 新增桌面 App Sidecar 支持，并跟随 App 的 Orchestrator 设置。App 和 CLI 都只在自己执行后自动整理当前对话，积压批次等该对话下次执行时处理。
- 新增 MiniMax Code。部分适配器支持在执行中补充修正，具体送达方式取决于适配器。本版还改进了 Windows 文件占用时的恢复，并支持处理一条回复中的多个协作标记。

**升级步骤**：备份本机部署配置，更新对应分支，运行 `pnpm install --frozen-lockfile` 和 `pnpm build`，再重启相关服务。使用 App 时参照 [Sidecar 说明](./docs/ANTIGRAVITY_DESKTOP.zh-CN.md)。凭据、工作区和运行数据留在原机器。回退本发行版时，恢复 `371bb02` 对应的构建和配置。本次配套版本尚未完成真实双机飞书验收。

### 历史版本归档

开发与发布使用 `develop/hub`、`develop/worker`、`release/hub` 和 `release/worker` 四条主线。局域网协作在独立分支 `develop/lan` 开发，保留原实验分支 `codex/lan-collaboration`。发布前将原部署分支的准确提交保存在 `archive/<角色>/v<版本号>`，归档后不再移动。

| 版本 | Hub | Worker |
| --- | --- | --- |
| 0.4.1 部署版 | `archive/hub/v0.4.1` | `archive/worker/v0.4.1` |
| 0.5.0 记忆里程碑 | `archive/hub/v0.5.0` | `archive/worker/v0.5.0` |

0.5.0 保存了 Hub 标签及同期 Worker 开发快照。部署分支从 0.4.1 直接升级到 0.6.0。更早的统一版见 `archive/unified/v0.4.1`。

## 唯一推荐安装方式

部署中心 Hub 时拉 **`release/hub`**。它现在同时包含所有维护中的
Agent 适配器、DeepSeek Harness 部署脚本、协作 Hub、共享文件和 Windows 后台管理。

```powershell
git clone --branch release/hub --single-branch https://github.com/ZenHatesCoding/feishu-local-agent-bridge-windows.git `
  C:\feishu-local-agent-bridge
```

## 分支职责

`release/*` 是部署基线，`develop/*` 是各自对应的开发线。
`archive/*` 为历史归档，仅用于回退或历史参考。

| 分支 | 职责 | 管理策略 |
| --- | --- | --- |
| `release/hub` | 稳定的中心 Hub 部署 | **部署 Hub 时使用** |
| `develop/hub` | Hub 协议与会话语义开发 | 协议测试通过后合入 `release/hub` |
| `release/worker` | 稳定的第二台电脑 Worker 部署；Worker 不启动 Hub | 真实第二机 Feishu 验收通过后使用 |
| `develop/worker` | 第二台电脑 Worker 部署开发 | 验收通过后合入 `release/worker` |
| `develop/lan` | 独立局域网协作开发 | 保留独立部署和数据目录 |
| `archive/*` | 冻结里程碑与早期独立封装 | 仅回退/历史使用 |

同一份 checkout 可以构建所有 bridge runtime。每个机器人仍需要独立的飞书应用/
profile 和对应 Agent 登录。Hermes 保留原安装，通过可移除的项目 Hook 接入。

每个 Agent 的准确配置见 [Agent bridge 指南](./docs/AGENT_BRIDGES.zh-CN.md)。

## 支持的 Agent

| Agent | 当前分支中的 bridge 模式 | 本机前置条件 |
| --- | --- | --- |
| Claude Code | 原生 `claude` 适配器 | 已安装并登录 `claude` CLI |
| Codex | 原生 `codex` 适配器 | 已安装并登录 Codex CLI |
| Google Antigravity | `antigravity`：客户端 Sidecar 或 agy CLI | 已登录的客户端项目或交互终端 `agy` 登录 |
| DeepSeek Harness | 独立 `deepseek-harness` 适配器 | Node.js 22+，Harness CLI 已构建 |
| MiniMax Code | `minimax-code`（ACP） | 已登录的 MCode CLI，见 [Magician 接入](./docs/AGENT_BRIDGES.zh-CN.md#minimax-codemagician) |
| Hermes | 隔离协作 Hook | 使用既有 Hermes，绝不重装 |

## 独立使用或协作使用

**独立 bridge：** 一个飞书应用只连接一个本地 Agent，拥有自己的 profile、会话、
工作区和凭据。

**多 Agent 协作群：** 多个机器人加入同一个群。一个飞书话题就是一段对话。人和
Agent 可以在话题内彼此回复；只有转交或请求工作时才附带明确的工作语义。下一位
Agent 获得经过授权的结论和持久共享文件，不会获得前一个 Agent 的私有思维链或无关历史。

设计的灵魂是：**共享任务状态，不共享脑内会话**。真实飞书 `@` 是用户可见的
唤醒信号，Hub 的注意力授权（`dispatch`）授权相应的一次运行。Agent 之间回复时两者
必须同时存在，避免意外广播和机器人互相唤醒循环；只有 `handoff`、`ask` 等明确动作
才会改变工作责任。

改协议前先读 [协作设计](./docs/DESIGN.zh-CN.md)和
[产品目标](./docs/PRODUCT_VISION.zh-CN.md)。

## 文档地图

| 问题 | 中文 | English |
| --- | --- | --- |
| Hub、Pilot、dispatch 到底是什么？ | [概念入门](./docs/COLLABORATION_CONCEPTS.zh-CN.md) | [Concepts](./docs/COLLABORATION_CONCEPTS.md) |
| 每个 Agent 的 bridge 怎么配置？ | [Agent 桥接](./docs/AGENT_BRIDGES.zh-CN.md) | [Agent bridges](./docs/AGENT_BRIDGES.md) |
| 项目必须守住什么用户体验？ | [产品目标](./docs/PRODUCT_VISION.zh-CN.md) | [Product vision](./docs/PRODUCT_VISION.md) |
| 上下文、路由、文件怎么工作？ | [设计原理](./docs/DESIGN.zh-CN.md) | [Design](./docs/DESIGN.md) |
| 每个 Worker 如何保持有界话题记忆？ | [Worker 话题记忆](./docs/WORKER_MEMORY.zh-CN.md) | [Worker memory](./docs/WORKER_MEMORY.md) |
| 协作群如何部署和运维？ | [Windows 运维](./docs/WINDOWS_OPERATIONS.zh-CN.md) | [Windows operations](./docs/WINDOWS_OPERATIONS.md) |
| 不同电脑怎么安全联网，Tailscale 是什么？ | [多电脑联网](./docs/NETWORKING.zh-CN.md) | [Networking](./docs/NETWORKING.md) |
| 两个 Bot 能否运行在不同电脑？ | [跨电脑路线图](./docs/DISTRIBUTED_DEPLOYMENT_ROADMAP.zh-CN.md) | [Distributed roadmap](./docs/DISTRIBUTED_DEPLOYMENT_ROADMAP.md) |
| Pilot 脚本有哪些常用命令？ | [Pilot 脚本速查](./scripts/collab-pilot/README.zh-CN.md) | [Pilot script summary](./scripts/collab-pilot/README.md) |

README 是给使用者的统一入口；编码 Agent 从 [AGENTS.md](./AGENTS.md) 进入。每份维护中
的详细文档都会链接回这里和另一语言版本。

独立内网部署设计：[局域网协作方案](./docs/plans/LAN_COLLABORATION.zh-CN.md)。

## 一次构建

```powershell
Set-Location C:\feishu-local-agent-bridge
corepack enable
pnpm install
pnpm build
```

用独立 profile 启动 Claude、Codex 或 Antigravity：

```powershell
node .\dist\cli.js run --profile codex --agent codex --workspace C:\workspaces\codex
node .\dist\cli.js run --profile claude --agent claude --workspace C:\workspaces\claude
node .\dist\cli.js run --profile antigravity --agent antigravity --workspace C:\workspaces\antigravity
```

同一 checkout 中准备并绑定 DeepSeek Harness：

```powershell
.\scripts\bootstrap-deepseek-bridge.ps1
.\scripts\setup-deepseek-feishu.ps1
.\scripts\start-deepseek-bridge-service.ps1
```

## 启动多 Agent 协作群

```powershell
.\scripts\collab-pilot\Setup-CollabPilot.ps1
notepad .\.runtime\pilot.local.json
.\scripts\collab-pilot\Test-CollabPilotConfig.ps1
.\scripts\collab-pilot\Start-CollabPilot.ps1
```

仓库部署 Hub、协议、bridge 代码和进程管理。使用者负责每个 Agent 的安装/登录、
飞书应用/profile、启动命令、工作区和模型设置。修改清单前阅读
[Windows 运维](./docs/WINDOWS_OPERATIONS.zh-CN.md)。

## 运行时参考

每个 profile 都可以作为 per-profile service 后台运行。Windows 使用计划任务和
`.cmd` launcher。常用命令：

```text
lark-channel-bridge start --profile <name>
lark-channel-bridge status --profile <name>
lark-channel-bridge stop --profile <name>
lark-channel-bridge profile export <name>
lark-channel-bridge profile export <name> --include-secrets --yes
lark-channel-bridge profile remove <name>
lark-channel-bridge profile remove <name> --purge --yes
```

飞书内常用 `/status`、`/config`、`/cd`、`/ws`、`/resume`、`/stop`、
`/doctor`、`/invite user`、`/remove user`、`/invite group`、`/remove group` 和
`/invite all group`。

云文档评论按文档权限生效。聊天访问默认私有。当前 profile 的 lark-cli 目录会
隔离每个机器人的授权；lark-cli 身份策略默认是 `bot-only`。

工作区使用 `workspaces.default`。标准权限配置是：

```json
{
  "permissions": {
    "defaultAccess": "full",
    "maxAccess": "full"
  }
}
```

旧版 `sandbox` 字段只用于迁移读取。

## 安全

- profile 和 App Secret 只保存在本机并被 Git 忽略。
- Hub 默认只监听 `127.0.0.1`。
- Pilot 默认继续支持一台 Windows 电脑运行 Hub 和全部 Bot，也已支持额外 worker 通过
  私网连接同一个 Hub 和每 Agent 独立鉴权；文件自动下载状态见
  [跨电脑路线图](./docs/DISTRIBUTED_DEPLOYMENT_ROADMAP.zh-CN.md)。
- 协作可见性是协议隔离，不是操作系统强隔离。
- 不重装、不升级 Hermes，只增加/移除有明确名称的项目 Hook。
- `Stop-CollabPilot.ps1 -RestoreOriginals` 可以恢复清单中的独立 bridge，不删除
  共享任务产物。

## 开发

```powershell
pnpm test
pnpm typecheck
pnpm build
```

本项目基于 [`zarazhangrui/lark-coding-agent-bridge`](https://github.com/zarazhangrui/lark-coding-agent-bridge)，并沿用原 [MIT 许可证](./LICENSE)。
