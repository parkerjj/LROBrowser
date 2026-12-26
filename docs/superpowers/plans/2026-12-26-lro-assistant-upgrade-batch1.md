# LRO 助手升级 · 第一批（低风险功能）实施计划

> **执行方式：** 用户已授权直接按批推进，本批由当前会话逐项实现（superpowers:executing-plans），完成后做一次独立 review，通过后再开始第二批。

**目标：** 把油猴版 LRO 助手 1.3.27 里低风险、我们还没有的功能，按本项目的架构移植进集成版（基线为标准版 1.2.7 改造的 0.4.19）。

**架构：** 不整体替换文件，按功能移植。原生客户端已有数据或素材的，优先读原生（任务日志、职业图标、世界地图资料），不引入外站请求和内嵌大图。新功能放独立小模块，`lro-assistant-standard.mjs` 只负责接线。

**参照：** `/home/parker/下载/LRO助手-1.3.27+自动传送.user.js`、`docs/lro-assistant.md`、`AGENTS.md`

## 全局约束

- **任何外部模块不得影响 KE（KoreEngine）运行。** 本批只读客户端状态、只改显示；不包装 `Network.sendPacket`，不改 `sendKoreNativePacket`，不改原生列表的数据顺序。
- 不请求外站：只允许现有白名单，`ro.dvg.cn` / `ro.ro321.com` 不得用于 fetch。
- HTML 一律走 `setAssistantInnerHTML`；不使用 `GM_*`、`eval`、`new Function`。
- 新增可执行模块必须写入 `config/core-asset-roots.json` 和 `test/lro-assistant-integration.test.ts` 的依赖列表。
- 保留集成版独有行为：区服资料隔离、值不变不写 DOM、市场点“搜索”才查询、我们修正过的挖宝坐标。
- 中文界面、中文文档；不提交、不推送，等用户指令。

## 与原方案的差异（读代码后确认）

| 功能 | 结论 |
|---|---|
| 未鉴定装备显示真名 | **不用做。** 原生 `DB.getItemName` 与 `getPreferredItemDescription` 已经对未鉴定装备返回真名和正式说明，拾取提示、仓库、背包都走这两处 |
| 仓库整理 | 直接改原生仓库的排序下拉，不移植“MutationObserver 重排 DOM” |
| 职业图标 | 用客户端自带的 `renewalparty/icon_jobs_*.bmp`，不内嵌 91KB 图片 |
| 赏金看板 | 狩猎目标用服务器任务里的怪物 ID，出没地图查本地世界地图资料，不访问外站 |

## Review Focus

1. **切换服务器或换角色后**，赏金清单、物品标记、提示音冷却不得串到另一个服务器或角色。
2. **KE 自动存仓时仓库窗口开着**：逐个入库不得触发整表重建，否则主线程卡顿会拖慢 KE 的收发。
3. **菜单里混有非赏金选项**（“刷新个人任务”“取消”、其他 NPC 的 `[副本]` 菜单）：不得被当成赏金任务。
4. **浏览器禁止自动播放声音**：私信到来时不得抛出未处理异常，也不得在解锁后补播旧私信。
5. **同名但属性不同的装备**：标记其中一件，不得把精炼、卡片或词条不同的另一件一起标上。

## 任务 1：特殊地图 NPC 传送点、`#物品ID` 精确搜索、Mini Boss 开关

**文件：** 改 `src/assistant/lro-assistant-standard.mjs`、`src/assistant/lro-market-api.mjs`；测 `test/lro-assistant.node.mjs`、`test/lro-market-api.node.mjs`

- 传送：新页签 `['special', '特殊地图']`，8 个点（`mapLabel` 用地图名）：
  `c_tower1 235,218 梦魇钟楼`、`ein_dun02 17,251 矿山洞穴3层`、`moc_prydb1 103,54 梦魇金字塔`、`glast_01 195,270 深渊古城`、`mag_dun02 246,67 诺可罗德洞窟3层`、`niflheim 148,124 尼芙菲姆地下`、`ein_fild03 284,268 特殊警戒区欧斯`、`ein_fild05 162,287 实验体废弃场`
- 市场：`#501` 只匹配物品 501；请求只发一条带 `item_id=501` 的查询，不带 `q` 和 `option`；物品表没就绪也能查。
- 首领：设置 `bossAlertMiniEnabled`（默认 `true`）。`mobtype`（无效时看 `isBoss`）为 1 是 Mini，2 是 MVP。关闭后 Mini 不弹提示，小地图标记保留；自定义 ID 仍然提示；重新打开开关后，还在视野里的 Mini 会补提示一次。

- [x] 写失败测试 → 确认失败 → 实现 → 通过

## 任务 2：队伍血条与伤害统计的职业图标

**文件：** 改 `lro-assistant-standard.mjs`；测 `test/lro-assistant.node.mjs`

**接口：** `normalizePartyJob(value): number`（坐骑外观换算成本职，未知返回 0）；`showJobIcons(assistant, root)`（填充 `root` 里的 `.job-icon[data-job]`，同一职业只加载一次）

- `readPartyJobId` 优先读 `_job`：`job` 是显示用取值，穿婚纱等变装时会变成变装外观。
- 图标加载失败时不显示图标，血条照常。

- [x] 写失败测试（变装取本职、坐骑换算、图标只加载一次、失败不影响血条）→ 实现 → 通过

## 任务 3：物品总览收藏标记

**文件：** 改 `lro-assistant-standard.mjs`；测 `test/lro-assistant.node.mjs`

- 键：普通物品按物品 ID；装备按“物品 ID + 精炼 + 卡片 + 词条”。格子编号会随存取变化、账号键会随导入变化，都不能用来识别；代价是属性完全相同的装备会一起标记。标记时词条还没读到的，之后补读词条仍保留标记。
- 存 `ro-market-assistant:item-overview:v1:favorites`，按服务器隔离；切服时重读。
- “只看标记”筛选；导出、导入带上 `favorites`；清空总览时一并清空。

- [x] 写失败测试（同名但精炼不同的装备只标一件、切服隔离、导入导出）→ 实现 → 通过

## 任务 4：原生仓库排序

**文件：** 改 `vendor/v2/Online.js` 的 `createStorage`；测 `test/storage-order.test.ts`

- 下拉改中文：`默认顺序`、`名称升序`、`名称降序`、`种类排序`；选择记入仓库自己的 `_preferences`。
- 种类排序：武器按武器类型、防具按部位、卡片按可插部位，其余按物品类型，同类按中文名称。
- 列表整体到货时排一次；单件入库只把这一行插到正确位置，不重建列表。
- `_list` 顺序不变，`lroReadItems`、存取、拖拽、搜索不受影响。

- [x] 写失败测试（四种顺序、选择被记住、单件入库不重建其他行、搜索结果同样排序）→ 实现 → 通过

## 任务 5：私信提示音

**文件：** 新建 `src/assistant/lro-assistant-whisper.mjs`；改 `lro-assistant-standard.mjs` 接线；测 `test/lro-assistant.node.mjs`

**接口：** `createWhisperSound({ page, assistant, soundKey, readJson, writeJson, createWindow, focusWindow })` → `{ setEnabled, receive, importFile, openSettings, syncVisibility, resetCooldowns, window }`

- 模块开关 `whisperSoundEnabled`，默认关。监听 `ZC.WHISPER` / `ZC.WHISPER2` 处理完成之后的只读通知。
- 默认音效为本地合成的铃鼓声；可选 15 秒、2 MB 以内的自定义音频；音量可调、可试听、可恢复默认。
- 同一人 10 分钟内只响一次；自己发的不响；冷却记录只在内存里，不落盘。

- [x] 写失败测试（冷却、自己的私信、默认关闭、未解锁不抛错不补播、超限文件被拒）→ 实现 → 通过

## 任务 6：赏金看板

**文件：** 新建 `src/assistant/lro-bounty-board.mjs`；改 `src/assistant/lro-client-knowledge.mjs`、`scripts/lastro-quest-data.mjs`、`scripts/patch-lro-assistant.mjs`、`lro-assistant-standard.mjs`；测 `test/lro-bounty-board.node.mjs`、`test/lastro-quest-data.test.ts`、`test/lro-assistant-integration.test.ts`

**接口：**
- `createLastroQuestData(...).bountySnapshot(quests): Array<{questID, title, description, items, end_time, fromHuntingList, known, hunts}>`，仅赏金类；原生任务组件以 `lroReadBounties()` 提供
- `clientMonsterMaps(data, navigation, mobId): Array<[mapId, map, count|null]>`，按数量从多到少
- `createBountyClassifier({ destinations, parseLabel, stripSuffix })` 返回 `classifyBounty(label, info)` → `{ kind: 'monster'|'item'|'fixed'|'return'|'other', label, name?, itemId?, dest? } | null`

行为：
- 已接任务读原生任务日志，显示进度；未接任务来自赏金猎人菜单，按“服务器 + 角色”保存。
- 按钮：狩猎/BOSS/捕捉 → 传送到出没最多的地图（走原生世界地图传送及其检查）；收集 → 搜商店；寻找/送货/挖宝 → 已有传送点；完成 → 回所选城市的赏金猎人；其他只显示。
- 打包任务表里的 18 个挖宝、10 个送货、10 个寻找任务必须全部能对上传送点。

- [x] 写失败测试（打包任务全覆盖、菜单杂项不误收、角色隔离、怪物选图、关闭开关后不动作）→ 实现 → 通过

## 任务 7：收尾

- [x] 版本号改 `0.5.0`，更新 `docs/lro-assistant.md`
- [x] 跑 `pnpm lint`、`pnpm typecheck`、`pnpm test`、助手/市场/看板 Node 测试、`pnpm build`、`pnpm audit:iwa`、`git diff --check`
- [x] 独立 review，修完问题后重跑
