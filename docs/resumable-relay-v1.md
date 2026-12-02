# 可恢复 WebSocket 中转会话 v1

普通网页与 IWA 共用 JavaScript 会话状态机，Tauri 使用实现同一协议的 Rust 状态机。App 服继续通过 Direct TCP 连接。每个 Login、Char、Map 逻辑连接拥有独立随机会话 Token 和发送、接收序列。物理重连沿用该逻辑连接及 Map PacketCrypt 的状态。

## 协议和设置

每条 Relay 会话尝试协商 `wsproxy.resume.v1`。成功协商并完成服务端 `ready` 后才允许发送 RO 数据。控制 JSON 仅在 WebSocket 文本消息层处理。游戏数据以 UInt32 Big Endian 序号加原始 RO 字节传输。

- `auto` 是默认值。仅当第一次物理连接已经成功升级到 WebSocket、服务端没有返回子协议、且尚未收到或发送游戏数据时，才关闭该连接并重新使用旧版二进制协议。
- 普通 Web 受浏览器 WebSocket API 限制。Chrome 遇到缺少所请求子协议的 101 时只报告 1006，所以这种情况需要在登录面板手动选择「兼容旧版」。IWA 和 Tauri 可以检查 HTTP 升级响应的实际头部。
- `resume` 强制使用新版协议，子协议缺失或其他握手拒绝会终止连接。
- `legacy` 不发送子协议、控制 JSON 或序号，继续使用旧版二进制传输。
- 中转协议在登录面板设置。选项会保存在 `lastro-login-preferences`，旧记录缺少该字段时默认 `auto`。设置仅影响之后创建的 Relay 逻辑连接。会话 Token 仅保留在当前内存连接对象中。
- 服务器和连接模式选择仍使用现有规则。App 服继续走 Direct TCP。

## 传输实现

| 平台 | 物理传输 | 行为 |
| --- | --- | --- |
| 普通 Web | 浏览器原生 WebSocket | 协商并核实返回的子协议，监测 bufferedAmount，按会话代际忽略迟到事件，超时恢复并在 pagehide 取消。 |
| IWA | `TCPSocket`、经证书及主机名验证的 TLS、手工 WebSocket Upgrade | 使用官网 Origin 和浏览器 UA，验证 HTTP 101、Accept 和子协议。解析文本、二进制、续片及控制帧，严格验证 UTF-8、长度、顺序与客户端掩码。 |
| Tauri | 进程内 Rust、Tokio 与 Tungstenite | 逻辑会话跨物理连接保留。同一 WebView 的 Relay 会话共用有序 IPC 通道，并在会话关闭时释放对应订阅。接收 ACK 以 WebView 已保存的累计输入为界，发送与接收队列均设上限。 |

所有平台均使用单调时钟、15 秒初次握手、5 秒恢复握手、15 秒无入站消息检查、1 秒重试以及首次断线起算的 65 秒恢复期限。待确认的客户端数据限制为 1 MiB 或 4096 帧。只重放服务端累计 ACK 未确认的原序列帧。重放数据保留原字节和加密结果。接收端先保存或有序交付数据，再确认累计 ACK。

`attempt` 随同一逻辑会话的物理尝试递增。收到正常关闭码 1000 或协议拒绝码 4001 时终止逻辑会话，替换旧的物理连接时使用 4000。浏览器本地报告的 1006 可触发恢复，且只用于客户端内部状态。

恢复期间在封包构造及 PacketCrypt 处理前拒绝新的玩家操作。地图初始化、服务端挑战和游戏层心跳的必需回复可以进入同一个有界重传队列。物理连接恢复并收到应用层服务端 ping 后，客户端回复 pong，待本地接收队列排空且安静 250 毫秒后恢复操作。KE Host 持续转发原始 Map 输入，并向支持 `networkStateVersion: 1` 的 worker 发送 `connectionNetworkState`。事件包含 `gameSessionId`、`connectionGeneration`、`phase`、`protocol`、`nextGameSequence` 和 `nextGameByteOffset`，最后两个字段是该事件前已入队数据的累计水位。KE 队列溢出时，Host 标记该代 KE 输入失效，游戏连接继续接收。旧版 KE 仍通过现有的动作拒绝结果感知暂停。

游戏页面的轻提示展示恢复进度及结果。诊断和状态事件只公开当前协议、状态、恢复次数、时长与缓存大小。

暂停时选角与 NPC 对话保留当前界面，玩家可在恢复后重新提交。角色列表请求和地图验证应答可以随服务端重放进入发送队列。最终恢复失败会走断线流程，即使此前已请求返回选角。

## 验证范围

云端 PR 初始 13 个状态机测试现已纳入 Vitest 默认发现。新增浏览器 Mock Relay 覆盖恢复与重放，IWA loopback 测试覆盖帧和 TLS 握手，Rust loopback 测试覆盖升级、状态、重放、取消和 IPC 接收额度。

在官方二转入口进行过无账号凭据、无 RO 数据的握手测试。服务端返回新版 `ready`，约 5 秒后发送应用层 ping。中断约 1.1 秒后，用同一 Token 恢复成功并再次收到 `ready`。客户端主动发送 JSON ping 时，服务端以 4001 关闭连接。使用 `https://game.lastro.cn` 作 Origin 的 IWA TLS 升级通过。使用 `https://game.ltsd.ro` 作 Origin 并补齐浏览器 UA 和 Referer 的探测也收到 `ready`。正式账号下的游戏数据重放、服务端完整留存时长及各服务器节点的代理配置仍待验证。

在三转入口 `103.8.222.164:28569` 使用 IWA TLS 传输执行了一次同样无凭据的恢复探测。中断后在本地阻止拨号 50 秒，约 52.9 秒收到恢复 `ready`，约 58.1 秒完成客户端恢复。整个探测仅建立两次物理 WebSocket。

正式服务端没有公开恢复完成屏障字段，当前客户端使用服务端应用层 ping、已确认的本地接收交付及短暂静默作为保守恢复屏障。游戏内真实 Map 重放水位仍须在获授权的已登录游戏会话中验证。
