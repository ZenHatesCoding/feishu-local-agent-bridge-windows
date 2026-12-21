# Agent Bridge 配置指南

[返回中文 README](../README.zh.md) | [English](./AGENT_BRIDGES.md) |
[协作设计](./DESIGN.zh-CN.md) | [Windows 运维](./WINDOWS_OPERATIONS.zh-CN.md)

## 先回答分支问题

中心 Hub 电脑拉 `release/hub`。它包含 Claude Code、Codex、Antigravity、
DeepSeek Harness 的 bridge 能力，以及 Hermes Hook 和协作 Hub。第二台只运行
Worker、不能启动 Hub 的电脑拉 `release/worker`，并按 Worker 部署指南操作。
开发使用对应的 `develop/hub` 或 `develop/worker`；`archive/*` 只用于回退和历史参考。

## 共同前置条件

1. Windows、Git、Node.js 20.12+ 和 pnpm；DeepSeek Harness 建议 Node.js 22+。
2. 每个本地 Agent 已安装并完成自己的登录。
3. 每个机器人一个独立飞书 PersonalAgent 应用。
4. 每个机器人一个独立 `LARK_CHANNEL_HOME` 或 profile，不能共用 App Secret、
   会话锁和进程登记。
5. 仓库已执行 `pnpm install` 和 `pnpm build`。

飞书应用需要启用机器人能力和长连接消息事件。首次 profile 创建时按终端流程提供
App ID/App Secret；秘密进入本地加密存储，不写进脚本和 Git。

## 运行探活与进度

所有已维护的 bridge 适配器都会把底层进程中“有协议活动、但没有可展示正文”的事件
转换成不含隐私信息的活动心跳。心跳会刷新公共 idle watchdog，但不会暴露工具输入、
工具输出或模型推理。底层进程如果确实没有任何活动，仍会在配置的
`runIdleTimeoutMinutes` 到期后被终止。

任务运行满五分钟后，bridge 每五分钟报告一次粗粒度状态：仍在处理、工具仍在运行，
或正在等待 Agent 返回。卡片和 Markdown 模式更新已有流式回复；最终批量输出模式和
COT 模式发送一条简短状态。该状态只表达耗时和存活情况，不会虚构完成进度，也不会
泄露私有执行细节。

## 无人值守交付件

所有由 bridge 启动的 Agent 都是无人值守后台进程。bridge 会设置
`LARK_CHANNEL_UNATTENDED=1`，并向每个已维护 Agent 注入相同的运行约定：使用
非交互式库或命令行工具生成交付件，以无界面方式完成校验，再通过飞书回传；协作任务
则使用 `collab-artifact.cmd publish` 发布。

Agent 不得启动或自动化 WPS、Microsoft Office、文件选择器、保存确认框等交互式桌面
程序。即使设置成隐藏窗口，也不得使用 `PowerPoint.Application`、
`New-Object -ComObject`、`win32com` 等 Office/WPS COM 自动化生成、保存、导出或
检查交付件，因为系统注册的 COM 服务仍可能在用户桌面弹窗。缺少可靠的无界面生成器
或校验工具时，Agent 应明确报告缺失能力，不能要求用户在电脑上接着完成。

各受维护的 Agent 路径统一使用 Hub 生成的同一份协作提示。历史文件先以有界精简目录
出现；只有当前目标引用该 Artifact 时才给出完整路径/locator。Agent 如需额外一项，
使用 `collab-artifact.cmd resolve --task TASK --actor AGENT --name "准确文件名"`；目录
不足时才用 `--list`。Hermes 不再自行拼接一份完整历史提示。

`collab-artifact.cmd publish` 负责完整交付闭环。若当前私有 lark-channel 工作区丢失
bot 绑定，命令会在该隔离工作区内按 `bot-only` 自动修复并重试一次，之后才算失败。
Agent 不得拿自身 `.artifacts` 暂存目录冒充交付，也不得仅凭别的命令报错就让用户
重启 Bridge 或运行 doctor；只有该发布命令重试后仍失败，才能报告它的准确错误。

## 执行中的任务文本更新

状态：已在 `develop/hub`、`develop/worker` 实现。发布分支晋级及真实第二台电脑的
飞书验收是独立步骤；旧发布分支不会仅因更新 Agent 客户端就获得此能力。

| Agent / transport | 支持 | 原生机制 |
| --- | --- | --- |
| Codex app-server（默认业务调用） | 是 | 同一 thread／turn 的 `turn/steer` |
| DeepSeek Harness 标准 headless runner | 是 | 按次 Cordis 桥接插件调用同一 Agent 的 `steer` |
| Antigravity App Sidecar | 是 | 对绑定 conversation 调用 `agentapi send-message` |
| MiniMax Code ACP | 是 | 使用同一活动任务的 `mcode/session/steer` |
| Claude Code | 否 | 保持原有排队 |
| Antigravity agy CLI | 否 | 原有单次调用不变 |
| Hermes Hook | 不属于本次桥接能力 | 原生 gateway 行为不变 |

同一准入群／话题、同一逻辑 Agent 实例中，已授权的纯文本后续消息更新当前运行，
不另起进程、不共享跨话题会话。协作模式仍须取得该 Agent 的已接受 Hub dispatch。
更新串行处理、按消息 ID 去重；最终委派及结果报告使用最新 dispatch。被替代的
dispatch 以 failed 收尾，不重复发结果或唤醒负责人。已运行工具保留最初的已接受
dispatch 环境直至收尾，不修改 OS 权限，也不引入新的授权路径。

带附件、明确顺序要求（如“做完…再…”）、fanout 分配和 Agent 咨询回报仍排队。
斜杠命令保持原有处理。活动 handle 建立前、运行完成后到达的消息仍按普通调度。
原生确认仅表示接收，不保证模型遵从，也不代表 shell、渲染或上传已立即停止。
确认缺失／不确定时请求停止旧运行并明确报告；不会静默重试可能已被接受的输入。

记忆整理保持单次调用。Codex 的 `ignoreUserConfig` 集成及 adapter 的
`liveUpdates: false` 保留兼容 exec 模式，不支持 steer。DSH 要求标准 headless
runner 和原生 Agent/status API；临时插件不改写用户 profile。Antigravity 必须
同时更新 bridge、Sidecar 和 Hook 资产，仅更新 Node bridge 不够；收尾栅栏要求最新
输入后先出现模型调用，再发布最终结果。CLI 模式不继承 App 能力。

参考：[Codex app-server](https://learn.chatgpt.com/docs/app-server)、
[Antigravity Sidecars](https://antigravity.google/docs/sidecars)。
原生传输验证不等于真实第二台电脑的飞书验收。

## MiniMax Code（Magician）

`develop/hub` 和 `develop/worker` 都维护 `minimax-code` 适配器。
Windows 已用 MiniMax Code CLI 0.8.2 验证 ACP 通路。先安装官方 CLI，并在实际
运行 Agent 的电脑上登录。Windows 下为 profile 指定 Node 和 CLI 的 JavaScript
入口，便于取消时直接控制 CLI 进程。桌面应用可以独立运行。

```powershell
# 按本机安装位置修改，并使用该 Bot 自己的数据目录和工作区。
$env:LARK_CHANNEL_HOME = 'C:\profiles\magician'
$env:LARK_CHANNEL_MINIMAX_BIN = (Get-Command node.exe).Source
$env:LARK_CHANNEL_MINIMAX_ENTRY = 'C:\tools\mcode\node_modules\@minimax-ai\code\cli.js'
$env:LARK_CHANNEL_MINIMAX_DATA_DIR = 'C:\profiles\magician\model'
$env:MINIMAX_DATA_DIR = $env:LARK_CHANNEL_MINIMAX_DATA_DIR
mcode login --region cn  # 国际账号使用 global。
node .\dist\cli.js profile create magician --agent minimax-code --workspace C:\workspaces\magician
```

创建 profile 会把可执行文件和入口写入 `minimaxCode`。Pilot 的启动环境要保留
`LARK_CHANNEL_HOME` 和 `LARK_CHANNEL_MINIMAX_DATA_DIR`。省略后者时，Bridge
使用 profile 目录下的 `minimax-home`。登录 CLI 时，将 `MINIMAX_DATA_DIR`
指向同一个目录。每个 Bot 各自使用模型数据目录、飞书应用、profile 和工作区。
[MiniMax Code 官方安装与账号说明](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/installation.md)

在 Pilot 中添加 ID 为 `magician`、显示名为 `Magician` 的条目，启动参数为
`run --profile magician --agent minimax-code`。单机 `role: all` 时，重启中央 Hub
加载名单后再启动 Magician。等其他受影响的本机 Bridge 空闲后逐个重启，让它们读取
同一份名单。部署到第二台电脑时，在中央 Pilot 将 Magician 登记为
`runOnThisNode: false`，导出它的独立 Hub 凭据，再到第二台配置 `role: worker`。
Worker 使用导出的中央 Hub 地址和租户键，并启动本机 Bridge。在执行电脑上单独安装、
登录 MiniMax Code，并把 Magician 飞书应用绑定到本机的加密 profile。同一飞书应用
只运行一份监听进程。

飞书应用按协作群现有 Bot 对齐机器人能力、长连接消息事件、全量群消息和机器人间
收发权限。把 Magician 添加到目标群，并在自己的 profile 中准入该群。启用
`requireMentionInGroup` 时，群内仍要求真实 @。协作沿用 Hub 的 dispatch、
上下文、委派、Worker 话题记忆和 Artifact 交付，飞书 CLI 使用 Magician 的 bot-only profile。

| 能力 | MiniMax Code |
| --- | --- |
| 回复完成后续聊与新话题 | ACP 在同一 Bridge 会话范围和工作区恢复原生会话。需使用新上下文的协作轮次由 Hub 上下文和 Worker 话题记忆承接。 |
| 运行中追问 | 符合条件的纯文本追问走 `mcode/session/steer`。原生确认表示当前任务已接收更新。 |
| 取消、流式回复和图片 | ACP 取消、正文流式输出，支持 PNG/JPEG/GIF/WebP 图片。普通文件沿用 Bridge 工作区与交付路径。 |
| 记忆整理 | 独立 lightweight 调用，关闭工具且不复用业务会话。 |
| 交互问卷与桌面会话列表 | 支持普通聊天问答，以及恢复本作用域内的当前会话。MiniMax 原生问卷、工具交互审批、桌面和 CLI 历史选择器未接入飞书。 |
| 本地工具权限 | 默认和上限均使用 `full`。当前 ACP 适配遇到工作区限写或只读会拒绝执行，MiniMax 的权限模式没有可验证的等价隔离。 |

发布分支晋级与真实第二台电脑的飞书验收单独跟踪。Worker 自动化检查、本机 CLI 和
飞书联调分别验证各自的链路。

## Claude Code

前置：`claude --version` 和交互登录可用。

```powershell
$env:LARK_CHANNEL_HOME = 'C:\feishu-profiles\claude'
node .\dist\cli.js run `
  --profile claude `
  --agent claude `
  --workspace C:\workspaces\claude
```

第一次运行会创建/绑定飞书应用。协作清单中的 `launch` 使用同一条命令，并给它一个
稳定 Agent ID，例如 `claude`。

## Codex

### 官方 SDK 对话模式

建立独立的 Python 3.11 环境，用该环境的 Python 执行
`-m pip install openai-codex==0.179.0`。只在目标 Codex Worker 的本地 Pilot
清单中设置下列环境变量。

- `LARK_CODEX_SDK_PYTHON` 指向该环境的 Python 可执行文件。
- `LARK_CODEX_SDK_ENTRY` 指向 `adapters/codex-sdk/run.py` 的绝对路径。

Codex 可执行文件可以使用绝对路径，也可以使用 PATH 中的命令名。请在各 Bot 自己的启动环境中设置变量。

等 Worker 空闲后重启。[官方 SDK](https://developers.openai.com/codex/sdk/)
用配置的 Codex 可执行文件启动 App Server，沿用登录、沙箱、工作区和工具环境。
要求启用用户配置和正常的实时输入通道。每次请求使用独立 SDK 进程，按会话目录
恢复原生线程，支持重启后续聊。话题、工作区或权限策略变化时分别绑定。
连续两轮可检查 `session/fresh` 和 `session/resume` 日志。失败后不会自动重放任务。
回退时删除这两个变量并重启，保留 Worker 记忆库和会话目录。

所有使用 Codex 的飞书 Bot 都可独立启用。每个 Bot 使用自己的飞书配置、工作区和会话目录。话题群按话题续聊，普通群按群续聊。通过路由的消息会在排队前添加敲键盘表情。表情表示已收到消息，任务结束后清除。

### CLI 配置

前置：Codex CLI 已登录，`codex --version` 可用。非标准安装路径可以显式设置：

```powershell
$env:LARK_CHANNEL_HOME = 'C:\feishu-profiles\codex'
$env:LARK_CHANNEL_CODEX_BIN = 'C:\path\to\codex.cmd'
node .\dist\cli.js run `
  --profile codex `
  --agent codex `
  --workspace C:\workspaces\codex
```

## Google Antigravity

客户端 Sidecar 会在每次新建业务会话时跟随桌面端已设置的编排和执行模型。
独立的 `agy` 传输使用自己的 CLI 配置及模型覆盖。

支持显式选择现有 agy CLI 或客户端 Sidecar 两个入口。
需要在已登录的桌面项目中执行时，使用[客户端 Worker 指南](./ANTIGRAVITY_DESKTOP.zh-CN.md)。
客户端模式不会静默回退 CLI。下面的命令说明 CLI 模式。

先在可见的交互 PowerShell 中完成 `agy` 登录，确认它能直接输出结果。后台进程无法
替你处理 Google 登录提示。

```powershell
$env:LARK_CHANNEL_HOME = 'C:\feishu-profiles\antigravity'
$env:LARK_CHANNEL_ANTIGRAVITY_BIN = "$env:LOCALAPPDATA\agy\bin\agy.exe"
node .\dist\cli.js run `
  --profile antigravity `
  --agent antigravity `
  --workspace C:\workspaces\antigravity
```

CLI 入口使用 `agy` 协议，不会替换成其他 Agent。
`agy --print` 的等待上限默认是 60 分钟；这是防止遗留进程的安全上限，不是普通任务
时限。Antigravity 在研究、找图和文档制作期间通常没有可靠的增量文本，因此 bridge
不会开启空白 markdown 流，而是在完成后一次性发送最终回复。入站时不会额外发送
固定确认消息；长任务统一使用上文所述的五分钟探活状态。可在 profile 的
`antigravity.printTimeout` 中明确覆盖该上限。

## DeepSeek Harness

DeepSeek Harness 使用独立的 `deepseek-harness` Agent 类型和适配器。
`LARK_CHANNEL_DEEPSEEK_HARNESS_ENTRY` 只提供 Harness 入口路径，不再切换
Antigravity 的运行模式。

不要把旧 DeepSeek 或 Antigravity bridge 的 `bin` 目录加入该 Agent 的 `PATH`。
Pilot 会在所有清单环境覆盖完成后，最后把统一且不绑定身份的命令目录放到最前；适配器
再显式传入当前 profile 的 lark-channel 上下文。启动时，只有当前 App 确实写入当前
profile 的私有 target 文件，lark-cli 绑定才算成功；命令即使返回 0，只要写进了其他
profile，预检也会判定失败。

最省事的完整安装：

```powershell
.\scripts\bootstrap-deepseek-bridge.ps1
.\scripts\setup-deepseek-feishu.ps1
.\scripts\start-deepseek-bridge-service.ps1
```

bootstrap 默认把官方 Harness 克隆到 `vendor\deepseek-harness` 并构建 CLI。已有
Harness checkout 时：

```powershell
$env:DEEPSEEK_HARNESS_ROOT = 'D:\src\deepseek-harness'
.\scripts\bootstrap-deepseek-bridge.ps1 -SkipHarness
.\scripts\setup-deepseek-feishu.ps1
```

脚本最终设置的关键变量是：

```powershell
$env:LARK_CHANNEL_NODE_BIN = (Get-Command node).Source
$env:LARK_CHANNEL_DEEPSEEK_HARNESS_ENTRY = `
  'D:\src\deepseek-harness\apps\cli\lib\bin.js'
```

独立适配器使用 Node 启动 Harness 的 headless profile，并通过 stdin 传递
prompt，长话题不再受 Windows 命令行长度限制。入口导出 `runCli` 时，启动器会在
导入后显式调用它；仍兼容旧版导入即启动的入口。即使进程退出码为零，空回复也会
按失败报告，不再误记为完成。Justice/Antigravity 与
Chariot/DeepSeek 的 Agent 类型、配置和运行协议完全分离。Harness 的答案是最终
批量输出，不是可靠的增量流。因此 bridge 不维持空白 markdown stream，也不发送
固定的入站确认；任务完成后用普通话题回复一次性交付最终答案。长任务仍使用统一的
五分钟探活状态。

## Hermes

本项目不会安装、更新或重装 Hermes。协作部署只把
`adapters\hermes\HOOK.yaml` 和 `handler.py` 复制到配置指定的
`HERMES_HOME\hooks\feishu-collaboration-hub`。停止时只删除这个目录。

Hermes 的 venv、源码、配置、会话、记忆、技能和其他 Hook 都不属于本项目部署范围。
清单中的 `launch` 应指向现有 venv 的 `python.exe -m hermes_cli.main gateway run`。

Hook 只执行真实 `@Hermes` 的人类群消息；bot 发来的消息还必须在同一对话中存在
待处理的 Hub dispatch。授权运行时，Hermes 会收到当前 Agent 目录，以及与 Node
bridge 相同的 Bridge 接管协作标记约定；`reply` 只延续群聊对话，
不转移工作责任。Hook 会先把该 dispatch 标记为 accepted，并在运行结束时为同一个 dispatch
记录结果，再明确标记 completed 或 failed。

普通群和话题使用同一 Hub 协议。兼容网关副本需包含 `adapters/hermes/gateway-run.patch`
中的被动观察桥：群准入成功后、@ 过滤前调用 `message:observed`，不创建会话、模型运行或表情。
原生 @ 门槛保持启用。不会改动原始 Hermes 安装、凭据或模型设置；应用兼容补丁前必须核对
网关副本版本。单独安装 Hook 无法补回宿主或飞书在它之前已丢弃的消息。

协作群应采用 Hermes 的“群 chat ID 边界”，而不是逐个用户加白名单：设置
`FEISHU_GROUP_POLICY=open`，保持 `FEISHU_ALLOWED_USERS` 为空，并把获准飞书群的
`oc_...` chat ID 写入 `FEISHU_GROUP_ALLOWED_CHATS`。这样该群所有成员都能 @Fool；
其他群和私聊仍不在此授权范围内。该配置要求已安装的 Hermes Feishu 适配器支持
`FEISHU_GROUP_ALLOWED_CHATS`。

## 写入协作清单

先运行：

```powershell
.\scripts\collab-pilot\Setup-CollabPilot.ps1
notepad .\.runtime\pilot.local.json
```

每个 `agents[]` 条目至少需要：

- `id`、`displayName`、`aliases`；
- 实际 `launch.filePath`、`arguments`、`workingDirectory`；
- 独立 profile 所需的 `launch.environment`；
- 可选的原 bridge `original.stop/start`，用于无损切换和回退；
- Hermes 才需要的 `hermesHook`。

DeepSeek 协作进程示例：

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
      "--profile", "deepseek",
      "--agent", "deepseek-harness",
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

配置完成后执行 `Test-CollabPilotConfig.ps1`，再启动整组。完整字段和回退命令见
[Windows 部署与运维](./WINDOWS_OPERATIONS.zh-CN.md)。

Worker 本地记忆和各宿主独立 Skill：[运维说明](./WORKER_MEMORY.zh-CN.md)。
