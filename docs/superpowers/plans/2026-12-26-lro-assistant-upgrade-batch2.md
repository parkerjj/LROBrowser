# LRO 助手升级 · 第二批（装备锁、前往摊位并开店）实施计划

> **执行方式：** 第一批测试和独立 review 通过后开始；由当前会话逐项实现，完成后独立 review。

**目标：** 移植油猴版 1.3.27 的装备锁，并按本项目架构重写“前往摊位并开店”。

**架构：** 两项都不照搬原实现。原装备锁拦在 `Network.sendPacket`，KE 也从这里发包，照搬会挡住 KE；原“前往摊位”靠定时器反复发移动包，会和 KE 抢走路，而且店名是模糊匹配，可能开错店。

## 全局约束

- **装备锁只管玩家手动操作，绝不影响 KE。** 拦截点只放在原生界面的手动入口，不包装 `Network.sendPacket`、`sendKoreNativePacket`、`KoreEngineNativeAction`，不改背包、仓库、手推车的数据。必须有测试证明：同一件上锁物品，手动操作被拦，KE 的丢弃、卖店、存仓照常发包。
- 助手不替玩家走路，不发移动包。
- KE 处于全自动时，“前往摊位”直接拒绝并提示：摊位窗口打开期间 KE 无法移动，传送也会打断它的路线。只读取 KE 公开的状态，不改变它。
- 不请求外站；HTML 走可信入口；中文界面和文档；不提交、不推送。

## Review Focus

1. KE 正在卖店、丢弃、存仓或放手推车时，装备锁不得改变结果，也不得弹提示。
2. 上锁物品从别的手动入口绕过去：Alt+右键快速转移、一键搬运、数量输入框、交易窗拖放、收购店出售、摆摊。
3. 装备锁检查自身抛错时，原生操作照常进行，不能卡住界面。
4. 传送后摊位已收摊、换人、店名改了，或同一格附近有两家同名店：不得打开别的店。
5. 传送途中换角色、换服、关闭助手，或 KE 开始全自动：立即停止，不再开店。

## 任务 1：原生手动处置拦截点

**文件：** 改 `vendor/v2/Online.js`、`scripts/patch-lro-assistant.mjs`；测 `test/manual-item-guard.test.ts`

**接口：** `ManualItemGuard.check: null | (action, items) => string`，返回拦截原因或空字符串；`allowManualItemAction(action, items): boolean`，有原因时写入聊天窗并返回 `false`，未设置检查或检查抛错时返回 `true`。`action` 取 `drop | cart | trade | sell | buyingStore | vending`。桥接名 `UI/ManualItemGuard`。

入口：地面拖放、手推车拖放（背包和仓库来源）、背包与仓库的 Alt+右键转手推车、交易加物品、`NpcStore.submit`（卖店、收购店）、`Vending.onSubmit`（摆摊）。

- [x] 写失败测试（逐个入口、KE 路径不经过、检查抛错时放行）→ 实现 → 通过

## 任务 2：装备锁模块

**文件：** 新建 `src/assistant/lro-item-lock.mjs`；改 `lro-assistant-standard.mjs` 接线、`config/core-asset-roots.json`；测 `test/lro-item-lock.node.mjs`

- 开关 `itemLockEnabled`，默认关。按账号和服务器保存。
- 可按类别上锁（沿用物品总览的分类），也可在物品详情窗口单独上锁或解锁。
- 客户端没有永久编号，按物品 ID、精炼、阶级、卡片、词条识别，同属性的一起保护（到期时间不参与，存仓和手推车的更新封包里没有它）。
- 设置窗写明范围：拦丢弃、玩家交易、卖 NPC、卖收购店、放手推车、摆摊；不拦存仓、使用、穿戴、邮寄、精炼；**不影响 KE**。

- [x] 写失败测试 → 实现 → 通过

## 任务 3：前往摊位并开店

**文件：** 新建 `src/assistant/lro-shop-visit.mjs`；改 `lro-assistant-standard.mjs` 接线；测 `test/lro-shop-visit.node.mjs`

- 市场记录和本地记录有地图与坐标时，提供“前往并开店”按钮；没有坐标的不提供。
- 同一地图且目标摊位已在视野内：直接开店（与玩家点招牌相同）；否则用快捷传送同一个原生请求传到摊位坐标，等到达后开店。
- 开店条件必须全部满足：店名完全一致、坐标完全一致、记录里有店主或店主编号时也一致、只有一家符合；否则提示原因，不开店。
- 开店走实体自带的 `onRoomEnter`，与玩家点招牌相同。只请求一次，不重试。

- [x] 写失败测试 → 实现 → 通过

## 任务 4：收尾

- [x] 更新 `docs/lro-assistant.md`；跑全套检查；独立 review，修完问题后重跑
