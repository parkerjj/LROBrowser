# LRO 助手升级 · 第三批（词条识别修复、WASD 行走、开店助手）实施计划

> **执行方式：** 由当前会话逐项实现，每项先写失败测试；全部完成后独立 review。

**目标：** 修好助手里读错词条字段的旧问题，按本项目架构重写 WASD 行走和开店助手。

**优先级原则（用户 2026-12-26 确认）：** 助手里的自动化程序不得影响 KE；玩家手动触发的操作优先级高于 KE，不需要避让。据此，“前往开店”不再因 KE 全自动而拒绝。

## 全局约束

- 不包装 `Network.sendPacket`，不改 KE 的收发和状态。
- 不移植 `GM_*`、`localStorage`、模拟拖放和模拟输入框；不请求外站；中文界面和文档。
- 开店助手只填好清单，**最后的“开店”始终由玩家在原生窗口里点击**。

## Review Focus

1. 填入价格或数量与玩家看到的不一致：手推车在填写期间变化、同款多件、固定数量超过库存、栏位不够、原生窗口已有别的商品。
2. 价格明显填错（少打一个 0）时没有提醒。
3. 离线后的销量被当成确定成交写进账本。
4. WASD 在聊天、输入数量、录制快捷键、NPC 对话时误触发；松开按键、切窗口、换图后停不下来。
5. 镜头旋转后 W 不再是屏幕上方。

## 任务 1：词条字段

**文件：** `src/assistant/lro-assistant-ui.mjs`、`lro-item-lock.mjs`、`lro-assistant-standard.mjs`；测 `test/lro-assistant.node.mjs`

- `nativeItemOptions(item): [id, value, param][5] | null`，读 `Options[1..5].{index,value,param}`；没有词条资料时返回 `null`。拍卖查询封包用的是另一种字段，但助手不读它，所以不支持。
- 改用它的地方：装备锁识别、一键换装识别和完整性检查、总览取物识别、总览词条显示、总览仓库指纹。
- 没有词条的旧搭配记录继续有效。

- [x] 失败测试 → 实现 → 通过

## 任务 2：前往开店不避让 KE 全自动

- 去掉 KE 全自动时的拒绝；KE 崩溃恢复期间仍拒绝，因为恢复本身正在传送，两次传送会互相打断。

- [x] 失败测试 → 实现 → 通过

## 任务 3：WASD 行走

**文件：** 新建 `src/assistant/lro-keyboard-walk.mjs`；改 `lro-assistant-input.mjs`、`vendor/v2/Online.js`、`scripts/patch-lro-assistant.mjs`；测 `test/lro-keyboard-walk.node.mjs`、`test/keyboard-walk-native.test.ts`

- 开关 `keyboardWalkEnabled`，默认关。开启后 W/A/S/D 不再触发技能栏热键（原生默认把它们设为技能栏热键）。
- 按住走、松开停；方向以屏幕为准，随镜头旋转。
- 原生入口 `MapControl.lroWalkTo(x, y)`：与点地面走同一套检查、同一个移动封包，并取消自动寻路。
- 输入框有焦点、按着 Ctrl/Alt/Shift、输入法组字、录制快捷键、NPC 对话、数量输入框、商店窗口打开时，按键照旧交给原生。

- [x] 失败测试 → 实现 → 通过

## 任务 4：开店助手

**文件：** 新建 `src/assistant/lro-merchant.mjs`（界面与接线）、`src/assistant/lro-merchant-ledger.mjs`（纯逻辑）；改 `vendor/v2/Online.js`、`scripts/patch-lro-assistant.mjs`、`lro-assistant-standard.mjs`；测 `test/lro-merchant.node.mjs`、`test/vending-fill.test.ts`

- 开关 `merchantEnabled`，默认关；资料按服务器、账号、角色保存。
- **准备：** 列出手推车物品；勾选、数量（留空为全部）、单价；记住每种商品的价格；搜索、只看未定价；店名；挂牌总额；最多 20 套模板。
- **填入：** 玩家点“填入开店窗口”。窗口没开时使用一次露天商店技能并等待；填入前重新核对手推车。价格低于最近一天看到的最低挂牌价 20%，或低于上次售价 30%，先列出提醒，再点一次才填。
- 原生入口 `Vending.lroFill(rows, title)`：一次校验全部商品，任何一项不符就整单不填并返回原因。
- **销售记录：** 只听封包，不包装原生方法。开店成功、每笔售出自动记录；带着摊位离线后重新上线，按服务器发来的营业清单核对；摊位已不在时，由玩家对照手推车确认，不自动记成交。

- [x] 失败测试 → 实现 → 通过

## 任务 5：收尾

- [x] 更新 `docs/lro-assistant.md`；跑全套检查；独立 review，修完问题后重跑
