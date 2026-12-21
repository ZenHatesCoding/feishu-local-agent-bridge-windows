# 飞书多 Agent 协作设计

[返回中文 README](../README.zh.md) | [English](./DESIGN.md) |
[概念入门](./COLLABORATION_CONCEPTS.zh-CN.md) | [产品目标](./PRODUCT_VISION.zh-CN.md) |
[Windows 运维](./WINDOWS_OPERATIONS.zh-CN.md) | [跨电脑路线图](./DISTRIBUTED_DEPLOYMENT_ROADMAP.zh-CN.md)

本文解释这个项目真正解决的问题、用户能得到什么体验，以及为什么不能把四个
机器人简单拉进一个群就算“多 Agent 协作”。

## 一句话思路

**飞书负责承载人与 Agent 的可见对话和真实通知，Hub 负责机器可判定的对话状态、
上下文权限与回复授权。一个飞书话题就是一段对话，`@` 谁就授予谁一次受控回复；
工作责任只能由显式工作动作改变。**

它带来的核心效果是：用户可以先让 World 深度分析，再在同一个话题 `@Chariot`
接着实现。Chariot 自动拿到前序结论、证据和产物，不需要用户复制聊天记录，也
不会拿到 World 的私有思维链、秘密或无关运行日志。

## 为什么四个机器人在一个群里还不够

所有获准群聊都走同一协议。有话题时保留已有 tenant/chat/thread 地址，普通群使用
tenant/chat/`_chat`。`_chat` 只是内部协议边界，不能当成飞书 thread ID 发给接口；
普通群的本地账本和记忆 scope 仍是 chat ID。获准观察先进入本地账本和 Hub，再判断回复门槛；
无 @ 不启动模型。后来 @ 时使用与话题相同的有界 Worker 记忆，其他群和话题仍然隔离。
Hub 的提示信封保持简短，不重新引入无限增长的历史注入。

四套独立桥接各自只知道自己收到的消息和自己的模型会话。直接拉群会出现三个
根本问题：

1. 第二个 Agent 不知道第一个 Agent 已经做了什么。
2. 所有机器人可能抢答，或者机器人互相 `@` 后形成唤醒循环。
3. 把所有聊天和模型会话粗暴合并，又会泄露私有运行信息并污染上下文。

因此项目没有建立“第五个万能 Agent”，也没有把四个模型塞进同一个会话。它在
四个执行 Agent 之外增加一个很薄的本地控制面：Collaboration Hub。

```mermaid
flowchart LR
    U["用户与飞书话题"]
    W["World / Codex"]
    J["Justice / Antigravity"]
    C["Chariot / DeepSeek Harness"]
    F["Fool / Hermes"]
    H["Collaboration Hub"]
    L["追加式任务账本与 Artifact 登记"]

    U <-->|"可见消息与真实 @"| W
    U <-->|"可见消息与真实 @"| J
    U <-->|"可见消息与真实 @"| C
    U <-->|"可见消息与真实 @"| F
    W <-->|"事件、授权、上下文投影"| H
    J <-->|"事件、授权、上下文投影"| H
    C <-->|"事件、授权、上下文投影"| H
    F <-->|"事件、授权、上下文投影"| H
    H <--> L
```

Hub 不运行模型，也不替 Agent 回复飞书。它只回答四类问题：

- 这是哪个任务？
- 当前谁负责？
- 这次到底授权谁工作？
- 对这个 Agent 来说，哪些上下文可见？

## 正确性来自边界，不来自提示词自觉

系统把一次协作拆成三个相互独立但必须对齐的平面：

| 平面 | 唯一真相 | 负责内容 |
| --- | --- | --- |
| 控制面 | Hub 账本 | 任务、所有权、dispatch、因果关系、幂等与生命周期 |
| 消息面 | 飞书 | 用户可见对话、真实 `@`、话题与文件交付 |
| 执行面 | 各 Agent bridge | 模型进程、工作区、登录状态、网络和当前 bot 身份 |

任何一个平面都不能冒充另一个平面：飞书中的文本 `@` 不是授权，Hub dispatch
不是物理唤醒，模型名称也不是飞书发送身份。正确实现必须显式关联三者，并对关联
关系做校验。由此得到以下不变量：

- 一个话题只映射到一个任务；Hub 是任务状态的唯一真相；
- 一次 Agent 运行只消费一个发给自己的待处理 dispatch；
- Agent 发起的动作必须引用触发本轮运行的父 dispatch；
- 发消息和发文件必须使用当前 bridge 注入的 bot profile，不能从工作目录猜身份；
- 每个 bot 独立通过群准入策略，不能用另一个 bot 的白名单或凭据代替；
- 网络代理按具体进程注入，不能污染 Hub 或飞书长连接。

## 设计的灵魂：共享任务状态，不共享脑内会话

本项目共享的是**经过筛选、可追溯的任务状态**，不是某个模型的完整会话快照。

应该共享：

- 用户的任务、约束和后来确认的修改；
- 已接受的结论与设计决策；
- 证据、风险、开放问题；
- 文件路径、提交、文档和其他产物引用；
- 已完成事项、失败原因和明确的下一步。

不应该共享：

- 原始思维链；
- 临时草稿和无关工具输出；
- Agent 自己的运行跟踪、内部会话元数据；
- App Secret、访问令牌和其他秘密；
- 与当前飞书话题无关的历史。

这样做有两个重要结果。第一，接手者拿到的是可执行的交接包，而不是一大段难以
消化的聊天转储。第二，每个 Agent 仍能保留自己的模型、推理强度、速度、工具和
长期记忆；协作层不会把它们磨成同一个 Agent。

## 话题就是任务边界

任务 ID 由稳定的三元组确定：

```text
tenantKey + chatId + threadId -> taskId
```

因此：

- 同一个话题里的多轮消息属于同一任务；
- 同一个群里的两个话题是两个任务，互不串上下文；
- 普通私聊和非话题消息默认不进入协作模式，保留原桥接行为；
- 任务边界由飞书中用户看得见的结构决定，不靠模型猜测。

这也是为什么真实验收必须在**话题群的同一个话题**中进行。

## `@` 与 dispatch：必须同时成立的双钥匙

飞书 `@` 和 Hub dispatch 分别解决不同问题：

- **真实 `@`**：让飞书把事件送到目标机器人，是物理唤醒信号。
- **dispatch**：Hub 记录“谁授权谁做什么”，是逻辑工作许可。

人类 `@Agent` 可以直接创建一次分配和 dispatch。Agent 想唤醒另一个 Agent 时，
必须先在 Hub 执行结构化的 `handoff` 或 `ask`，成功后再在飞书真实 `@` 对方。
只有文字 `@` 而没有待消费 dispatch，目标桥接会安静忽略。

这套双钥匙是设计中最关键的一点：

- 飞书通知仍然对用户可见，不会变成黑箱后台编排；
- 提示词里伪造一句“@Chariot”不能获得授权；
- 同一个 dispatch 只能被接收一次，重试不会重复执行；
- 机器人互相引用、回复或误 `@` 不会无限循环；
- 用户直接选择 Agent 的操作仍然自然，只需要正常 `@`。

一条人类消息同时 `@` 多个 bot 时，每个收到事件的 bridge 都保留该飞书事件中的完整
结构化 `@` 列表。第一个通过认证且自身确实在目标列表中的 bridge 一次提交全部目标，Hub
原子创建所有 dispatch；后到回调只会幂等重放。因此回调到达顺序不会再导致只有第一个
bot 响应。

Agent 需要委派时，只在最终回答中输出一个 `collaboration_reply`、`collaboration_ask` 或
`collaboration_handoff` 标记。Bridge 而不是模型负责消费标记、写入带父 dispatch 的
动作、解析目标当前身份，并在同一话题为该动作发送一次真实 mention。同一最终回答可包含
多个完整标记，Bridge 按顺序逐个派发，并从可见正文中移除全部标记。并行子任务使用
多条 `ask`，不改变负责人；`handoff` 仍然转移责任。每个目标保持独立授权及失败提示。
提示词只提供 Hub 已在
当前飞书群观察到的 roster；其中没有 `open_id`、shell 命令或全局 bot 名单。roster 未
出现某个名字只表示未知，不能据此判断该 bot 不在群里。面向群聊的协作文本会移除裸
飞书 ID；投递失败会在话题中明确报告，不再只写日志。

`ask` 还有一条由 bridge 统一执行的收尾规则，适用于**所有** Bot adapter：被咨询的
Bot 只返回自己的结论和 Artifact。Hub 原子记录该 `return` 后，会解析**当前**负责人并
创建 return dispatch；产生结果的 bridge 再把同一条最终结果带着一次真实飞书 `@` 发给
该负责人。被咨询的模型不应自行输出第二个 `reply` / `handoff` / `ask` 标记来叫醒负责人；
若仍输出，bridge 会在这次咨询中忽略它。这样 Codex、Claude、Antigravity、DeepSeek
Harness 和 Hermes 不会因为提示词或模型习惯不同而重复回唤负责人。

每台电脑维护一份追加式本地话题账本，只记录本机 bridge 实际收到的消息、已下载附件和
Bot 结果，供本机 Bot 按需查询。它不会复制到另一台电脑，也不会把本机路径当成可跨机
位置。Hub 提示词只带当前 dispatch 和本地查询命令，不再自动塞入不断增长的历史。

协作标记只有开始和结束标签都存在时才可执行。若最终回答中出现未闭合标记，Hub 会
记录一次由 Hub 授权的 `repair` 动作，并向产生该标记的 bridge 返回固定的纠错指令；
bridge 让同一个 Bot 只重做完整标记。畸形文本绝不会创建 dispatch 或真实 `@`；Hub 对
同一活动运行最多允许一次重做，仍不合格则把该运行记录为失败。

身份注册表只描述“哪个已连接 bridge 当前代表哪个飞书 bot”，不承载凭据。凭据
始终留在各自 profile。Pilot 把身份无关的 `lark-cli` 入口放到所有 Agent 的 `PATH`
最前面；入口只转发到真实 CLI 并保留当前 Agent 的环境。因此外部工作目录中即使
残留同名脚本，也不能让一个 Agent 使用另一个 bot 的身份回复。

## 所有权不是聊天礼仪，而是状态机

Hub 为每个任务维护当前负责人和有期限的 lease。协作动作有明确语义：

| 动作 | 所有权变化 | 谁被唤醒 | 用途 |
| --- | --- | --- | --- |
| `assign` | 交给用户 `@` 的 Agent | 被 `@` 的 Agent | 首次选择或人工改派 |
| `handoff` | 转给目标 Agent | 目标 Agent | 正式接手后续工作 |
| `ask` | 不变 | 被咨询 Agent | 局部审查或专业咨询 |
| `return` | 不变 | bridge 一次真实回唤当前负责人 | 交回结果与产物 |
| `complete` | 任务关闭 | 无 | 当前负责人确认完成 |
| `repair` | 不变 | 无 | Hub 授权一次无效协作标记重做 |

只有当前负责人可以 `handoff`、`ask` 或 `complete`。Hub 限制单条因果委派链的
最大深度，并用飞书 message ID 和 action key 做幂等控制。路由正确性不依赖
“请 Agent 自觉”。

## 上下文如何进入、存储和分发

一次正常接手经历以下过程：

1. 用户在话题中 `@World`。
2. World bridge 把标准化消息提交给 Hub。
3. Hub 追加消息、负责人 lease 和给 World 的 dispatch。
4. World bridge 只读取对 World 可见的任务投影，确认 dispatch 后才运行 Codex。
5. World 的最终答复以 `return` 事件写回账本。
6. 用户在同一话题 `@Chariot`。
7. Hub 改派负责人并为 Chariot 创建一次新 dispatch。
8. Chariot bridge 获得原始任务、World 的公开结果、产物引用和自己的目标，然后运行。

账本是追加式 JSONL。每个事件都有顺序号、幂等键、任务 ID、时间和可见性。当前
负责人、参与者和 dispatch 状态都是从事件重放得到的投影，不由四个机器人各自
保存一份容易冲突的“真相”。

## 可见性如何共享与隔离

Hub 在返回上下文前按目标 Agent 过滤事件：

| 可见性 | 能看到的人 | 典型内容 |
| --- | --- | --- |
| `task-public` | 当前任务参与者 | 用户要求、公开结论、最终结果 |
| `handoff` | 交接双方 | 专门的交接说明 |
| `targeted` | 指定 Agent | `ask` 的局部问题和回答 |
| `private-runtime` | 产生它的 Agent | 不应传播的运行信息 |
| `secret` | 无人，拒绝入账 | token、App Secret 等秘密 |

“参与任务”本身也是门槛。未被分配、咨询或转交的 Agent 不能读取该任务上下文。
过滤发生在 Hub，不只是提示 Agent “请不要看”。

这里必须诚实说明边界：四个进程目前以同一个 Windows 用户运行，所以这是**协作
协议层的隔离**，不是操作系统强隔离。Agent 若拥有全盘工具权限，理论上仍可读取
同一用户有权限访问的文件。需要强保密时，应使用不同 Windows 用户、容器或远程
执行环境。

## 给 Agent 的消息有什么特殊设计

进入协作模式时，桥接不会只把用户原话转发给模型，而是在普通
`bridge_context` 和用户消息之前插入一个机器可读的 `collaboration_context`：

```text
collaboration_context
  contract
    taskId
    currentOwner
    yourDispatch: reason, objective, hop（当前因果链深度）, status
    rules
  localJournal: 本机话题 scope 与 local-context 查询命令

bridge_context
  chatId, threadId, sender, mentions, messageIds...

用户本次原始消息
```

这个信封刻意把几件事拆开：

- `taskId` 告诉 Agent 正在处理哪个持续任务；
- `currentOwner` 消除“现在到底谁负责”的歧义；
- `yourDispatch` 是本轮唯一目标，不让历史淹没当前指令；
- `localJournal` 只提供当前话题的本机按需查询入口，不自动注入历史；
- `rules` 要求先做结构化动作，再真实 `@`，并禁止泄露思维链和秘密；
- 用户原话保持原样放在最后，模型仍能理解自然语言意图。

Agent 被要求输出结论、证据、产物路径和下一步，而不是输出私有推理过程。最终可见答复
会同时记录为 Hub 任务事件和本机节点账本记录，供后续按需使用。

Hub 账本仍是追加式控制面事实来源。每个 Worker 独立维护观察账本和长度受控的话题记忆。
话题以 chatId:threadId 为边界，普通群以 chatId 为边界；只记录该 Worker 实际收到的消息、
已下载附件和可见结果。记忆不会跨 Worker 同步，本机路径不是跨机器 Artifact locator。

Pilot 默认启用 SQLite 记忆。Worker 自动注入带来源的当前状态、摘要卡片和近期原文，
进一步检索受累计预算限制。自动归纳保留来源；维护失败时阻止静默丢失历史。
绑定命令校验实例、话题和运行边界，详见[Worker 记忆运维](./WORKER_MEMORY.zh-CN.md)。
群聊默认每轮新建会话。Codex SDK 模式在同一会话范围、工作区及权限策略下恢复本 Worker 的原生线程；Hermes 保留原生 session 的控制。Hub 冷存储和
Hermes 原生 session 压缩仍是独立工作。

## 转发层级是因果链，不是话题寿命

`hop` 表示嵌套工作委派深度，不是消息数。`ask` / `handoff` 加深一层，咨询回报关闭
对应层级，普通回复不加深嵌套。独立的自主消息计数包含回报，`maxConversationTurns`
约束该因果链继续发出 reply、ask、handoff；最终回报仍可送达，防止无限互相唤醒。
深度从父子关系推导，兼容旧 hop 计数，不重写账本或重置会话。
用户每次在话题中重新指定 Agent，都会
创建深度为 1 的新根 dispatch；Agent 在该轮运行中 `ask` 或 `handoff` 时，子
dispatch 才在父 dispatch 的基础上加 1。因此，同一个长期话题可以经历任意多轮
正常工作，不会因为历史累计到 8 次就永久失效。

仍保留因果深度上限，是为了阻止错误提示或模型行为造成 Agent 之间无限互相唤醒；
它不限制业务任务的总轮数。每个 Agent 动作必须携带触发当前运行的父 dispatch，
Hub 会校验父项属于同一任务、目标确实是该 Agent 且状态为 `accepted`。dispatch
结束时由 bridge 明确写成 `completed` 或 `failed`，而不是一直停留在已接受状态。
同一动作的幂等键也包含父 dispatch，所以不同人工轮次中的相同自然语言不会被
误判成旧请求。

配置项因此命名为 `maxCausalDepth`。旧清单中的 `maxHops` 只作为迁移兼容读取，
新清单和文档不再使用会让人误解为“话题累计次数”的名称。

## 文件不是文字附注，而是一等共享产物

PPT、Word、Excel、PDF、图片和压缩包不能只靠最终回复里的一段路径文字来交接。
项目为此定义了 `artifact` 事件和内容寻址的共享文件库：

```text
.runtime/artifacts/<taskId>/<sha256>/<safe-file-name>
```

每个共享产物包含：

- 稳定 artifact ID、原文件名和种类；
- 共享副本的本机绝对路径；
- SHA-256、字节大小和可选 MIME；
- 创建者与可见范围；
- 能取得时保存飞书 `message_id` 和 `file_key`。

文件发布是一个原子工作流，而不是“先发飞书、以后希望有人记得登记”：

1. Agent 创建文件。
2. `collab-artifact.cmd publish` 计算哈希并复制到任务共享库。
3. 命令使用当前 Agent 已绑定的飞书身份把文件回复到原话题。
4. 只有发送成功后才向 Hub 追加 artifact 事件。
5. 后续 Agent 先看到有界文件目录；仅当本轮明确引用时，`selectedArtifacts` 才给出
   共享路径、locator 和完整性信息。

Pilot 启动的每个 Agent 还会获得一份仅用于本地工具边界的、属于该 Agent 自己的 Hub
能力凭据。普通 bridge 使用常规凭据环境名；如果模型运行时出于安全目的清洗了名称看起来
像凭据的环境变量，协作命令会使用这份显式能力。它只存在于该 Agent 的本地进程树，绝不
进入提示词、日志或账本，也不会让一个 Agent 获得另一个 Bot 的身份。因此文件交付不再
依赖某个模型运行时是否保留环境变量。

登记文件不等于每轮都把文件内容或完整路径塞进模型。若目录不足以定位，Agent 可用
`collab-artifact.cmd resolve --list` 查看精简元数据，再以 `--name` 或 `--id` 精确取得一项。

外部 API 的幂等键属于传输协议字段，必须满足平台长度限制。它由任务、Agent 和
内容哈希的有界片段稳定生成，而不是把任意长度的任务 ID 直接拼接进去；完整
SHA-256 仍保存在 artifact 记录中承担内容完整性，不依赖短幂等键承担安全校验。

World、Justice 和 Chariot 在协作任务中被明确要求使用该命令代替裸
`lark-cli --file`。Fool 保留 Hermes 原生附件发送：Hermes 最终回复中的真实本机
文件路径会由隔离 Hook 在发送前自动快照和登记。用户发给任一 Agent 的入站附件
也会在下载和安全策略校验通过后自动进入同一共享库。

共享的是快照，不是脆弱的源路径。即使 Agent 后来清理自己的工作目录，其他
Agent 仍可读取共享副本。同一任务中的相同文件按 SHA-256 去重；artifact 事件仍
遵守 `task-public`、`handoff`、`targeted` 和 `private-runtime` 可见性过滤。

Artifact 是交付件的协议抽象，不等于 Hub 必须保存文件内容。当前单机 provider 是
`.runtime/artifacts` 本地快照；跨电脑目标采用可插拔 locator：代码和 Markdown 引用
Git repository/commit/path，PPT、Word、Excel、PDF、图片和用户附件优先引用飞书
message/file 或云盘资源，大型数据按需引用对象存储。Hub 只维护任务归属、创建者、
可见性、摘要、完整性和 locator；接手 Bridge 负责拉取并生成本机缓存路径。

这种分层允许更换文件后端而不改变任务、dispatch 和上下文协议，也避免为了获得
Artifact 语义而强制部署另一套中央文件服务器。

## 网络是 Agent 运行能力，不是全局副作用

Hub 与飞书连接默认直连本机和飞书；需要代理访问模型服务的 Agent 只在自己的
子进程环境中获得代理。以 Antigravity 为例，启动器可读取 Windows 当前用户代理，
但 `HTTP_PROXY`、`HTTPS_PROXY` 和 `ALL_PROXY` 只传给 `agy.exe`，同时保留
`NO_PROXY=127.0.0.1,localhost`。这避免模型服务的网络要求改变 Hub、其他 Agent
或飞书长连接的路由。

认证数据与网络可达性也是两个维度。启动器只构造进程环境，不重装 Agent、不修改
登录缓存，也不把一次上游 EOF 解释为认证失效。健康判断应分别观察 bridge 连接、
Agent 进程、模型端点和代理上游。

Fool 使用同样的协议，但通过一个隔离 Hermes 源码副本和可移除 Hook 实现输入
注入、未经授权唤醒取消与结果记录。Hermes 原源码、venv、配置、会话、记忆和
技能不被重装或覆盖。

## 本地存储故障与执行边界

Agent 传输与共享持久化的故障边界不同：

| 路径 | 设计与失败后果 |
| --- | --- |
| Codex app-server、DeepSeek Harness、Claude Code | 原生执行通过进程管道通信，不续写 App IPC 文件租约。DSH／Claude 仍创建启动文件，所有桥接仍依赖共享持久化。 |
| Antigravity App | 请求、结果和租约跨 Sidecar／Hook 文件边界；持续存储故障会令执行归属不确定，必须停止运行。 |
| Hermes Hook | Hub 协调走 HTTP，使用自身网关生命周期，不使用 App 文件租约；这不保证 Hermes 内部存储没有问题。 |
| 会话状态、工作区状态、会话目录 | 串行原子写入并有界重试替换；后台持久化失败会报告，但不取消原生执行。内存状态保留，重启恢复可能落后。 |
| 进程注册表 | 包括同步退出写入在内，统一原子替换及有界重试；短暂读取失败会重试，无法读取或格式损坏报错，绝不视为空进程列表。归属／锁状态未知仍报错，不能为了掩盖错误启动重复进程。 |
| 附件缓存、Artifact 快照（含 Hermes Hook 快照） | 使用各写入者独有的临时文件，重试发布已经下载／复制的内容，不重放 Agent 任务；持续失败就报告该文件交付失败，不虚报成功。 |

共享在线文件发布对 `EPERM`、`EACCES`、`EBUSY` 最多重试一秒，永久错误直接返回。
各写入者使用独立临时文件，失败清理；成功替换前保留完整旧目标。异步公共封装使用
原生 rename，避免底层库的嵌套重试暗中突破预算。离线 profile 目录迁移／归档保留
显式迁移及回滚合同，不属于活动任务续租。这些保护不重试任意磁盘写入、不绕过持续
权限错误、不保证崩溃持久性，也不保证 Hub ledger／SQLite／模型服务永不失败。

## 更新执行中的任务

在同一会话和 Agent 实例内，经授权的纯文本修正可以进入原生运行，而不是另起排队
任务。Hub 仍负责准入和任务身份；桥接层串行处理原生回执，以最新接受的 dispatch
收尾。这不在 Agent 之间共享私有会话。各接入方式的支持状态、排队例外、送达不确定
处理及取消边界统一见 [Agent 桥接](./AGENT_BRIDGES.zh-CN.md#执行中的任务文本更新)。

## 完整 mention 的规范路由

默认 distributed 事件源会保留任一收到回调的 bridge 所见完整结构化 `@` 列表，因此
`@World @Justice` 无需第五个飞书应用也会原子创建两个 fan-out dispatch。静默
Coordinator 仍是已有此类应用的部署可选项：它提供单一有序事件源，但不运行模型、不回复，
凭据始终保留在 Git 忽略的本机配置中。

无论实现如何演进，以下原则不变：飞书是操作界面，Hub 是唯一任务真相，Agent
保留各自能力，上下文按任务和权限投影，真实通知与正式授权必须对应。

Pilot 默认继续以 `all` 角色在同一台 Windows 电脑运行 Hub 和全部本机 Bot；也支持
主电脑兼任中心、额外 `worker` 通过私网连接。每 Agent 独立凭据约束调用身份，Artifact
使用 provider locator 表达跨节点位置，Coordinator 等待窗口覆盖普通跨网乱序。
接收端自动下载、原子 claim 和生产安全加固的状态见
[跨电脑路线图](./DISTRIBUTED_DEPLOYMENT_ROADMAP.zh-CN.md)。

Worker 现独立维护有界话题状态、带来源的摘要和完整本地记录。
启用、预算、整理、来源回查与迁移见 [Worker 话题记忆](./WORKER_MEMORY.zh-CN.md)，
部署验收合同见[详细设计](./plans/WORKER_TOPIC_MEMORY.zh-CN.md)。
