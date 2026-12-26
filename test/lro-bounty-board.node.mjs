import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildLastroQuestMetadata, createLastroQuestData } from '../scripts/lastro-quest-data.mjs';
import { createAssistantPacketBus } from '../src/assistant/lro-assistant-packets.mjs';
import { createStandardAssistant } from '../src/assistant/lro-assistant-standard.mjs';
import { acceptedBountyTasks } from '../src/assistant/lro-bounty-board.mjs';

const metadata = buildLastroQuestMetadata(fs.readFileSync('vendor/core/data/questinfo/QuestInfo.js', 'utf8'));
const KEY = 'ro-market-assistant:bounty-board:v1:100:200';

function fixture() {
  const page = new JSDOM('<!doctype html><html><body><canvas id="roRenderer"></canvas></body></html>', { url: 'https://assistant.test/', pretendToBeVisual: true }).window;
  const original = globalThis.MutationObserver; globalThis.MutationObserver = page.MutationObserver;
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const session = { AID: 100, GID: 200, Character: { GID: 200, name: '甲', level: 99, job: 4012 }, Entity: { GID: 200, display: { name: '甲' }, position: [50, 50], job: 4012, life: { hp: 100, maxhp: 100 } } };
  const HUNTINGLIST = function () {}, ALL_QUEST_LIST_V3 = function () {}, sent = [], warps = [];
  const data = createLastroQuestData({ getInfo: () => ({ Title: 'Unknown Quest' }), getMonsterName: id => ({ 1002: '波利', 1004: '蜂兵' }[id] || 'Unknown'), legacyMetadata: metadata, isLastro: true });
  let quests = {};
  const world = { mobData: { 1002: { kName: '波利' }, 1004: { kName: '蜂兵' }, 1007: { kName: '米杜拉' } },
    worldData: { few: { name: '少', mobs: [1002] }, many: { name: '多', mobs: [1002, 1007] }, unknown: { name: '未知', mobs: [1002] } } };
  const content = page.document.createElement('div'); content.className = 'content';
  const menuRoot = page.document.createElement('div'); menuRoot.append(content);
  const menu = { getRoot: () => menuRoot, setMenu(text) { content.replaceChildren(...text.split(':').filter(Boolean).map((label, index) => { const row = page.document.createElement('div'); row.dataset.index = index; row.textContent = label; return row; })); return 'native'; } };
  const inventory = { list: [], ui: { is: () => false }, setItems() {}, addItem() {}, removeItem() {} };
  const modules = new Map([
    ['Engine/SessionStorage', session], ['DB/DBManager', { getItemInfo: id => ({ identifiedDisplayName: '道具' + id }), getMapName: () => '普隆德拉', getJobName: () => '神射手' }],
    ['Renderer/EntityManager', { get: () => null, forEach() {} }], ['Renderer/MapRenderer', { currentMap: 'prontera' }],
    ['Network/NetworkManager', { sendPacket: packet => sent.push(packet) }], ['Network/PacketStructure', { ZC: { HUNTINGLIST, ALL_QUEST_LIST_V3 }, CZ: { PRIVATE_AIRSHIP_REQUEST: function () {} } }],
    ['UI/Components/Equipment/Equipment', { equip() {}, unEquip() {}, getItems: () => [], ui: { is: () => false } }], ['UI/Components/Inventory/Inventory', inventory],
    ['UI/Components/NpcMenu/NpcMenu', menu], ['UI/Components/Quest/Quest', { lroReadBounties: () => data.bountySnapshot(quests) }],
    ['Core/Client', { loadFile(_path, _ready, fail) { fail?.(); } }],
    ['DB/WorldMapData', { load: async () => world, navigationMobs: [['few', 1, 300, 5 * 65536 + 1002], ['many', 1, 300, 70 * 65536 + 1002]] }],
    ['UI/WorldMapActions', { teleport: async map => { warps.push(map); return true; } }],
  ]);
  const bus = createAssistantPacketBus();
  const app = createStandardAssistant({ page, modules, storage, subscribePackets: bus.subscribe });
  app.gameplayVisible = true;
  app.setModuleEnabled('bountyEnabled', true);
  app.installBountyMenuHook();
  const board = app.bountyBoard;
  return { page, storage, session, sent, warps, app, board, menu, world, modules,
    setQuests(value) { quests = value; }, receive: structure => { bus.emit(structure, {}, 'before'); bus.emit(structure, {}, 'after'); }, HUNTINGLIST, ALL_QUEST_LIST_V3,
    switchTo(gid) { session.GID = gid; session.Character.GID = gid; session.Entity.GID = gid; },
    rows: () => [...board.window.body.querySelectorAll('.task')].map(row => row.querySelector('span').textContent.trim()),
    button: (text, label) => [...board.window.body.querySelectorAll('.task')].find(row => row.textContent.includes(text))?.querySelectorAll('button').values().find(node => node.textContent === label),
    note: () => board.window.body.querySelector('.board-note').textContent,
    settle: () => new Promise(resolve => page.setTimeout(resolve, 5)),
    cleanup() { board.close(); page.queueMicrotask(() => page.close()); globalThis.MutationObserver = original; } };
}
const hunt = (questID, mobGID, huntCount, maxCount) => ({ questID, title: '', hunt_list: { [mobGID]: { mobGID, huntCount, maxCount } }, lastroBountySource: true, lastroBountyKeys: [String(mobGID)], lastroBountyOnly: true });

test('every packaged treasure, delivery and find task resolves to the place named in its own text', () => {
  const f = fixture();
  try {
    const quests = Object.fromEntries(Object.keys(metadata).filter(id => metadata[id].type === 7).map(id => [id, { questID: Number(id), hunt_list: {} }]));
    f.setQuests(quests);
    f.board.open();
    const tasks = f.board.tasks, fixed = tasks.filter(task => task.kind === 'fixed');
    assert.equal(tasks.length, 561, 'no packaged bounty task is dropped');
    assert.equal(fixed.length, 38);
    assert.deepEqual(fixed.filter(task => !task.dest).map(task => task.label), []);
    assert.equal(new Set(fixed.map(task => task.dest)).size, 38, 'two tasks never share a destination');
    // 任务说明带坐标的，传送点必须落在同一处附近，防止别名写错地图。
    f.app.renderModuleManager();
    f.app.shadow.querySelector('.bounty-travel-open').click();
    for (const task of fixed) {
      const point = metadata[task.key.slice(6)].desc.match(/\((\d+),(\d+)\)/);
      if (!point) continue;
      const row = f.app.bountyTravel.window.body.querySelector(`[data-travel="${task.dest}"]`).closest('.travel-row');
      const [x, y] = row.querySelector('.travel-coordinate').dataset.location.match(/(\d+)\D+(\d+)\D*$/).slice(1).map(Number);
      assert.ok(Math.abs(x - point[1]) <= 6 && Math.abs(y - point[2]) <= 6, `${task.label} -> ${task.dest} ${x},${y}`);
    }
    assert.deepEqual(tasks.filter(task => task.kind === 'return').map(task => task.label), ['送货任务-完成送货', '完成寻找']);
    assert.equal(tasks.filter(task => task.kind === 'other').length, 30, 'only the 30 challenge tasks have no action');
    assert.deepEqual(tasks.filter(task => task.key === 'quest:30501').map(({ kind, name, itemId, amount }) => ({ kind, name, itemId, amount })), [{ kind: 'item', name: '疯兔娃娃', itemId: 740, amount: 2 }]);
    assert.equal(tasks.find(task => task.label.includes('捕捉狸猫')).kind, 'monster');
  } finally { f.cleanup(); }
});

test('hunter menus save their offers, other NPC menus never touch them, and accepted tasks replace offers', () => {
  const f = fixture();
  try {
    f.board.open();
    assert.match(f.note(), /与赏金猎人对话后/);
    assert.equal(f.menu.setMenu('[狩猎] - 波利★★:[收集] - 疯兔娃娃★:[寻找] - 走失的花斑喵:刷新个人任务:取消'), 'native');
    assert.deepEqual(f.rows(), ['可接 [狩猎] - 波利★★', '可接 [收集] - 疯兔娃娃★', '可接 [寻找] - 走失的花斑喵']);
    assert.match(f.note(), /可接清单读取于/);
    const saved = f.storage.getItem(KEY);
    for (const other of ['存仓库:取消', '[副本] 天空之城:取消', '[寻找] 丢失的戒指:取消', '购买:贩卖:取消']) f.menu.setMenu(other);
    assert.equal(f.storage.getItem(KEY), saved);
    f.setQuests({ 30001: hunt(30001, 1002, 12, 80) });
    f.board.sync();
    assert.deepEqual(f.rows(), ['已接 狩猎任务-猎杀波利（12/80）', '可接 [收集] - 疯兔娃娃★', '可接 [寻找] - 走失的花斑喵']);
    f.menu.setMenu('当前没有可接的赏金任务。:取消');
    assert.deepEqual(f.rows(), ['已接 狩猎任务-猎杀波利（12/80）']);
    f.app.setModuleEnabled('bountyEnabled', false);
    assert.equal(f.board.window.host.hidden, true);
    f.menu.setMenu('[狩猎] - 蜂兵:取消');
    assert.doesNotMatch(f.storage.getItem(KEY), /蜂兵/, 'a disabled module records nothing');
    f.board.open();
    assert.equal(f.board.window.host.hidden, true);
  } finally { f.cleanup(); }
});

test('offers and accepted tasks never leak to another character or server', () => {
  const f = fixture();
  try {
    f.setQuests({ 30001: hunt(30001, 1002, 1, 80), 30601: { questID: 30601, hunt_list: {} } });
    f.receive(f.HUNTINGLIST); f.receive(f.ALL_QUEST_LIST_V3);
    f.menu.setMenu('[收集] - 疯兔娃娃:取消');
    f.board.open();
    assert.equal(f.rows().length, 3);
    f.switchTo(201); f.board.sync();
    assert.deepEqual(f.rows(), ['当前没有赏金任务。'], 'the previous character is still in the native log');
    f.receive(f.HUNTINGLIST); f.board.sync();
    assert.deepEqual(f.rows(), ['已接 狩猎任务-猎杀波利（1/80）']);
    f.receive(f.ALL_QUEST_LIST_V3); f.board.sync();
    assert.equal(f.rows().length, 2);
    f.switchTo(200); f.board.sync();
    assert.deepEqual(f.rows(), ['可接 [收集] - 疯兔娃娃']);
    f.receive(f.HUNTINGLIST); f.receive(f.ALL_QUEST_LIST_V3); f.board.sync();
    assert.equal(f.rows().length, 3);
    f.board.profileChanged(); f.board.open();
    assert.deepEqual(f.rows(), ['可接 [收集] - 疯兔娃娃'], 'same ids on another server wait for new lists');
  } finally { f.cleanup(); }
});

test('hunting goes to the most populated map through the native teleport, once per click', async () => {
  const f = fixture();
  try {
    f.setQuests({ 30001: hunt(30001, 1002, 12, 80), 30002: hunt(30002, 1004, 80, 80) });
    f.menu.setMenu('[收集] - 捕捉米杜拉魔物★:[收集] - 疯兔娃娃:[寻找] - 走失的波利:取消');
    f.board.open();
    const go = f.button('波利（12/80）', '传送');
    go.click(); await f.settle();
    assert.deepEqual(f.warps, ['many']);
    assert.match(f.note(), /多（many），资料数量 70 只/);
    f.button('捕捉米杜拉', '传送').click(); await f.settle();
    assert.deepEqual(f.warps, ['many', 'many']);
    assert.equal(f.sent.length, 0, 'monster travel sends nothing itself');
    let searched = '', opened = null;
    f.app.websiteMarket = { search: value => { searched = value; } };
    f.button('疯兔娃娃', '搜商店').click();
    assert.equal(searched, '疯兔娃娃');
    f.app.encyclopedia.openMonsterMap = (id, name) => { opened = [String(id), name]; };
    f.button('波利（12/80）', '查怪物').click();
    assert.deepEqual(opened, ['1002', '波利']);
    f.button('走失的波利', '传送').click();
    assert.equal(f.sent.length, 1);
    assert.deepEqual([f.sent[0].mapname, f.sent[0].x, f.sent[0].y], ['prontera', 155, 284]);
    f.board.window.body.querySelector('.city-go').click();
    f.button('蜂兵（80/80）', '回赏金猎人')?.click();
    assert.equal(f.sent.length, 1, 'a pending trip blocks further requests');
  } finally { f.cleanup(); }
});

test('a slow map lookup is dropped after closing, disabling or switching character', async () => {
  const f = fixture();
  try {
    f.setQuests({ 30001: hunt(30001, 1002, 12, 80) });
    let release = null;
    f.modules.get('DB/WorldMapData').load = () => new Promise(resolve => { release = () => resolve(f.world); });
    for (const interrupt of [() => f.board.close(), () => f.app.setModuleEnabled('bountyEnabled', false), () => f.switchTo(201), () => { f.app.gameplayVisible = false; }]) {
      f.app.setModuleEnabled('bountyEnabled', true); f.app.gameplayVisible = true; f.switchTo(200);
      f.board.open(); f.board.sync();
      f.button('波利', '传送').click(); await f.settle();
      interrupt(); f.board.sync(); release(); await f.settle();
      assert.deepEqual(f.warps, []);
    }
    f.app.gameplayVisible = true; f.switchTo(200); f.board.open(); f.board.sync();
    f.world.worldData = {};
    f.button('波利', '传送').click(); await f.settle(); release(); await f.settle();
    assert.match(f.note(), /没有波利的出没地图/);
  } finally { f.cleanup(); }
});

test('an accepted offer leaves the saved list for good, but only when it is the same kind of task', () => {
  const f = fixture();
  try {
    f.menu.setMenu('[狩猎] - 波利:[收集] - 捕捉波利魔物:[寻找] - 走失的波利:取消');
    f.setQuests({ 30001: hunt(30001, 1002, 0, 80), 30601: { questID: 30601, hunt_list: {} } });
    f.receive(f.HUNTINGLIST); f.receive(f.ALL_QUEST_LIST_V3);
    // 找人任务做完后变成“完成寻找”，狩猎任务交掉后从日志消失；看板没打开也要记住。
    f.setQuests({ 30600: { questID: 30600, hunt_list: {} } });
    f.board.open();
    assert.deepEqual(f.rows(), ['已接 完成寻找', '可接 [收集] - 捕捉波利魔物']);
  } finally { f.cleanup(); }
});

test('a new offer with the name of a task just handed in is hidden until the log refreshes, not deleted', () => {
  const f = fixture();
  try {
    f.setQuests({ 30001: hunt(30001, 1002, 80, 80) });
    f.board.open();
    f.menu.setMenu('[狩猎] - 波利:取消');
    f.board.sync();
    assert.equal(f.rows().length, 1);
    f.setQuests({}); f.receive(f.HUNTINGLIST); f.board.sync();
    assert.deepEqual(f.rows(), ['可接 [狩猎] - 波利']);
  } finally { f.cleanup(); }
});

test('a task sent in both quest lists shows one row with the live bounty count', async () => {
  const f = fixture();
  try {
    const quest = hunt(30001, 1002, 80, 80);
    quest.hunt_list['bounty:1002'] = { mobGID: 1002, huntCount: 3, maxCount: 80 }; quest.lastroBountyKeys = ['bounty:1002'];
    f.setQuests({ 30001: quest });
    f.board.open();
    assert.deepEqual(f.rows(), ['已接 狩猎任务-猎杀波利（3/80）']);
    f.button('波利', '传送').click(); await f.settle();
    assert.deepEqual(f.warps, ['many']);
  } finally { f.cleanup(); }
});

test('a failed save is reported instead of looking saved', () => {
  const f = fixture();
  try {
    f.board.open();
    f.storage.setItem = () => { throw new Error('quota'); };
    f.menu.setMenu('[狩猎] - 波利:取消');
    assert.match(f.note(), /清单保存失败/);
  } finally { f.cleanup(); }
});

test('expired tasks are hidden and multi-target tasks list each monster', () => {
  const quest = { questID: 1, title: '[赏金] 狩猎：波利、蜂兵', description: '', items: [], end_time: 0, known: true, fromHuntingList: true,
    hunts: [{ mobGID: 1002, mobName: '波利', huntCount: 5, maxCount: 5 }, { mobGID: 1004, mobName: '蜂兵', huntCount: 1, maxCount: 5 }] };
  const list = acceptedBountyTasks([quest, { ...quest, questID: 2, end_time: 10 }], () => null, 20_000);
  assert.deepEqual(list.map(({ key, kind, progress }) => [key, kind, progress]), [['quest:1:1002', 'other', '5/5'], ['quest:1:1004', 'monster', '1/5']]);
});

test('unknown titles keep their monster targets and boss names drop the verb', () => {
  const f = fixture();
  try {
    const row = { questID: 5, title: '冒险任务-狩猎波利', description: '', items: [], end_time: 0, known: false, fromHuntingList: false, hunts: [{ mobGID: 1002, mobName: '波利', huntCount: 0, maxCount: 5 }] };
    assert.equal(acceptedBountyTasks([row], () => null).length, 1);
    assert.equal(acceptedBountyTasks([{ ...row, hunts: [] }], () => null).length, 0);
    f.menu.setMenu('[BOSS] - 狩猎蜂兵:[狩猎] - 猎杀波利:取消');
    f.board.open();
    assert.deepEqual(f.board.tasks.map(task => task.name), ['蜂兵', '波利']);
  } finally { f.cleanup(); }
});
