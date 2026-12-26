import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createItemLock, itemLockKey } from '../src/assistant/lro-item-lock.mjs';
import { createStandardAssistant } from '../src/assistant/lro-assistant-standard.mjs';
import { createAssistantPacketBus } from '../src/assistant/lro-assistant-packets.mjs';

const sword = (extra = {}) => ({ index: 3, ITID: 1201, type: 5, count: 1, RefiningLevel: 7, slot: { card1: 4001 }, Options: [undefined, { index: 5, value: 10, param: 0 }], ...extra });
const armor = (extra = {}) => ({ index: 4, ITID: 2301, type: 4, count: 1, ...extra });

function fixture({ values = new Map() } = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://assistant.test/' });
  const page = dom.window, guard = { check: null };
  const session = { AID: 100, Entity: {} };
  const inventory = { list: [sword(), armor()] };
  const infoRoot = page.document.createElement('div');
  infoRoot.innerHTML = '<div class="ItemInfo"></div>'; page.document.body.append(infoRoot);
  const modules = {
    'Engine/SessionStorage': session, 'UI/Components/Inventory/Inventory': inventory,
    'UI/Components/ItemInfo/ItemInfo': { getRoot: () => infoRoot },
    'DB/DBManager': { getItemName: item => `物品${item.ITID}` },
  };
  let written = true;
  const lock = createItemLock({
    page, guard, storageKey: 'lock', assistant: { gameplayVisible: true, getAmdModule: name => modules[name] ?? null },
    readJson: (key, fallback) => values.has(key) ? JSON.parse(values.get(key)) : fallback,
    writeJson: (key, value) => { if (written) values.set(key, JSON.stringify(value)); return written; },
    createWindow: () => {
      const host = page.document.createElement('div'), body = page.document.createElement('div');
      host.append(body); page.document.body.append(host); return { host, body };
    },
    focusWindow() {}, categories: [['weapon', '武器'], ['equipment', '普通装备']], classify: item => item.type === 5 ? 'weapon' : 'equipment',
  });
  return {
    page, guard, session, inventory, modules, lock, values, failWrites() { written = false; },
    button: () => infoRoot.querySelector('.lro-item-lock button'),
    box: category => page.document.querySelector(`input[data-category="${category}"]`),
    status: () => page.document.querySelector('.status').textContent,
    cleanup: () => page.close(),
  };
}
const toggle = (f, category, checked) => {
  const box = f.box(category); box.checked = checked;
  box.dispatchEvent(new f.page.Event('change', { bubbles: true }));
};

test('the guard is installed only while the module is on', () => {
  const f = fixture();
  try {
    assert.equal(f.guard.check, null);
    f.lock.setEnabled(true);
    assert.equal(typeof f.guard.check, 'function');
    assert.equal(f.guard.check('drop', [sword()]), '', 'nothing is locked by default');
    f.lock.setEnabled(false);
    assert.equal(f.guard.check, null);
  } finally { f.cleanup(); }
});

test('locking one item from its detail window protects it from every manual disposal', () => {
  const f = fixture();
  try {
    f.lock.setEnabled(true);
    f.lock.itemViewed(f.inventory.list[0]);
    assert.match(f.button().textContent, /上锁/);
    f.button().click();
    assert.equal(f.button().getAttribute('aria-pressed'), 'true');
    for (const action of ['drop', 'cart', 'trade', 'sell', 'buyingStore', 'vending']) assert.match(f.guard.check(action, [sword()]), /物品1201.*已上锁/, action);
    assert.equal(f.guard.check('drop', [armor()]), '');
    assert.match(f.guard.check('sell', [armor(), sword()]), /物品1201/, 'one locked item stops the whole sale');
    f.button().click();
    assert.equal(f.guard.check('drop', [sword()]), '');
  } finally { f.cleanup(); }
});

test('the lock follows the item between containers and ignores volatile fields', () => {
  const same = itemLockKey(sword());
  assert.equal(itemLockKey(sword({ index: 99, count: 5, WearState: 2, IsDamaged: 1, IsIdentified: 1, PlaceETCTab: 1 })), same);
  for (const other of [{ RefiningLevel: 8 }, { slot: { card1: 4002 } }, { Options: [undefined, { index: 5, value: 11, param: 0 }] }, { enchantgrade: 1 }, { ITID: 1202 }]) {
    assert.notEqual(itemLockKey(sword(other)), same, JSON.stringify(other));
  }
  assert.equal(itemLockKey({ ITID: 1201, Options: [], slot: {} }), itemLockKey({ ITID: 1201 }), 'missing and empty details are the same item');
  assert.equal(itemLockKey(sword({ grade: 2 })), itemLockKey(sword({ enchantgrade: 2 })), 'storage and cart updates name the grade differently');
  assert.equal(itemLockKey(null), '');
});

test('category locks can be set aside for single items, and single locks survive category changes', () => {
  const f = fixture();
  try {
    f.lock.setEnabled(true); f.lock.openSettings();
    toggle(f, 'weapon', true);
    assert.match(f.guard.check('drop', [sword()]), /已上锁/);
    assert.equal(f.guard.check('drop', [armor()]), '');
    f.lock.itemViewed(f.inventory.list[0]); f.button().click();
    assert.equal(f.guard.check('drop', [sword()]), '', 'one weapon is released');
    assert.match(f.guard.check('drop', [sword({ RefiningLevel: 0 })]), /已上锁/, 'the other weapons stay locked');
    f.lock.itemViewed(f.inventory.list[1]); f.button().click();
    toggle(f, 'equipment', true); toggle(f, 'equipment', false);
    assert.match(f.guard.check('drop', [armor()]), /已上锁/, 'a lock set on the item itself is never removed by a category');
  } finally { f.cleanup(); }
});

test('rules are kept per account and survive a restart', () => {
  const values = new Map(), first = fixture({ values });
  first.lock.setEnabled(true); first.lock.itemViewed(first.inventory.list[0]); first.button().click(); first.cleanup();
  const f = fixture({ values });
  try {
    f.lock.setEnabled(true);
    assert.match(f.guard.check('drop', [sword()]), /已上锁/);
    f.session.AID = 101;
    assert.equal(f.guard.check('drop', [sword()]), '');
    f.session.AID = 100;
    assert.match(f.guard.check('drop', [sword()]), /已上锁/);
  } finally { f.cleanup(); }
});

test('the lock button appears only for items the player owns', () => {
  const f = fixture();
  try {
    f.lock.setEnabled(true);
    f.lock.itemViewed({ ITID: 9999, index: 3 });
    assert.equal(f.button(), null, 'a shop or market item is not owned');
    f.modules['UI/Components/Storage/Storage'] = { lroReadItems: () => [{ ITID: 9999, index: 3 }] };
    f.lock.itemViewed({ ITID: 9999, index: 3 });
    assert.ok(f.button());
    f.lock.itemViewed({ ITID: 8888 });
    assert.equal(f.button(), null, 'the button does not stay for the next item');
    f.modules['UI/Components/Equipment/Equipment'] = { lroReadEquipment: () => [{ item: { ITID: 8888 }, location: 2 }] };
    f.lock.itemViewed({ ITID: 8888 });
    assert.ok(f.button());
    f.lock.setEnabled(false);
    assert.equal(f.button(), null);
  } finally { f.cleanup(); }
});

test('a failed save is reported and never shown as locked', () => {
  const f = fixture();
  try {
    f.lock.setEnabled(true); f.lock.openSettings(); f.failWrites();
    toggle(f, 'weapon', true);
    assert.equal(f.box('weapon').checked, false);
    assert.match(f.status(), /保存失败/);
    f.lock.itemViewed(f.inventory.list[0]); f.button().click();
    assert.equal(f.button().getAttribute('aria-pressed'), 'false');
    assert.match(f.button().textContent, /失败/);
  } finally { f.cleanup(); }
});

test('damaged saved data is ignored', () => {
  for (const broken of [null, 5, 'x', [], { categories: 3, items: null }, { categories: { weapon: 'yes' }, items: { [itemLockKey(sword())]: 'no' } }]) {
    const f = fixture({ values: new Map([['lock:100', JSON.stringify(broken)]]) });
    try { f.lock.setEnabled(true); assert.equal(f.guard.check('drop', [sword()]), '', JSON.stringify(broken)); } finally { f.cleanup(); }
  }
});

test('the assistant wires the lock to the native guard and leaves the network untouched', () => {
  const dom = new JSDOM('<!doctype html><html><body><canvas id="roRenderer"></canvas></body></html>', { url: 'https://assistant.test/', pretendToBeVisual: true });
  const page = dom.window, original = globalThis.MutationObserver; globalThis.MutationObserver = page.MutationObserver;
  try {
    const values = new Map(), sendPacket = () => 'sent', guard = { check: null }, network = { sendPacket };
    const setItem = () => {};
    const itemInfo = { setItem, ui: { is: () => false }, getRoot: () => null };
    const modules = new Map([
      ['Engine/SessionStorage', { AID: 100, GID: 200, Character: { GID: 200, name: '测试角色' }, Entity: { GID: 200, position: [1, 1] } }],
      ['DB/DBManager', { getItemInfo: () => ({}), getItemName: () => '短剑', getMapName: () => '普隆德拉' }],
      ['Renderer/EntityManager', { get: () => null, forEach() {} }], ['Renderer/MapRenderer', { currentMap: 'prontera' }],
      ['Network/NetworkManager', network], ['Network/PacketStructure', { ZC: {} }], ['UI/ManualItemGuard', guard],
      ['UI/Components/Inventory/Inventory', { list: [sword()], ui: { is: () => false }, setItems() {}, addItem() {}, removeItem() {} }],
      ['UI/Components/ItemInfo/ItemInfo', itemInfo],
    ]);
    const app = createStandardAssistant({ page, modules, subscribePackets: createAssistantPacketBus().subscribe,
      storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } });
    assert.equal(app.settings.itemLockEnabled, false, 'off by default');
    app.gameplayVisible = true;
    app.setModuleEnabled('itemLockEnabled', true);
    app.renderModuleManager();
    [...app.shadow.querySelectorAll('.manager-module')].find(row => row.textContent.includes('装备锁')).querySelector('button').click();
    const box = app.itemLock.window.body.querySelector('[data-category="weapon"]');
    box.checked = true; box.dispatchEvent(new page.Event('change', { bubbles: true }));
    assert.match(guard.check('sell', [sword()]), /短剑.*已上锁/);
    assert.equal(network.sendPacket, sendPacket, 'the packet sender KE uses is never wrapped');
    app.setModuleEnabled('itemLockEnabled', false);
    assert.equal(guard.check, null);
  } finally { page.queueMicrotask(() => page.close()); globalThis.MutationObserver = original; }
});

/** 完整助手 + 可拖放的原生仓库和手推车。 */
function appFixture(details = {}) {
  const dom = new JSDOM('<!doctype html><html><body><canvas id="roRenderer"></canvas></body></html>', { url: 'https://assistant.test/', pretendToBeVisual: true });
  const page = dom.window, original = globalThis.MutationObserver; globalThis.MutationObserver = page.MutationObserver;
  page.DragEvent = class extends page.MouseEvent {
    constructor(type, init) { super(type, init); Object.defineProperty(this, 'dataTransfer', { value: init.dataTransfer }); }
  };
  const native = (html, extra) => {
    const host = page.document.createElement('div'), root = host.attachShadow({ mode: 'open' });
    root.innerHTML = html; page.document.body.append(host);
    return { _host: host, getRoot: () => root, __active: true, setItems() {}, addItem() {}, removeItem() {}, ...extra };
  };
  const values = new Map(), guard = { check: null }, dropped = [];
  const stored = sword({ index: 5, location: 2 });
  const storage = native('<div class="item" data-index="5"><div class="amount"><span class="count">1</span></div></div>', { lroReadItems: () => [{ ...stored }] });
  const cart = native('<div class="content"></div>', { list: [] });
  cart._host.addEventListener('drop', event => dropped.push(JSON.parse(event.dataTransfer.getData('Text'))));
  const modules = new Map([
    ['Engine/SessionStorage', { AID: 100, GID: 200, Character: { GID: 200, name: '测试角色' }, Entity: { GID: 200, position: [1, 1] } }],
    ['DB/DBManager', { getItemInfo: id => details[id] ?? {}, getItemName: item => `物品${item.ITID}`, getMapName: () => '普隆德拉' }],
    ['Renderer/EntityManager', { get: () => null, forEach() {} }], ['Renderer/MapRenderer', { currentMap: 'prontera' }],
    ['Network/NetworkManager', { sendPacket() {} }], ['Network/PacketStructure', { ZC: {} }], ['UI/ManualItemGuard', guard],
    ['UI/Components/Storage/Storage', storage], ['UI/Components/OnPushCart/OnPushCart', cart],
  ]);
  const app = createStandardAssistant({ page, modules, subscribePackets: createAssistantPacketBus().subscribe,
    storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } });
  app.gameplayVisible = true;
  app.setModuleEnabled('itemLockEnabled', true);
  app.itemLock.openSettings();
  return {
    page, app, guard, stored, storage, dropped,
    lockCategory(category, checked = true) {
      const box = app.itemLock.window.body.querySelector(`[data-category="${category}"]`);
      box.checked = checked; box.dispatchEvent(new page.Event('change', { bubbles: true }));
    },
    cleanup() { page.queueMicrotask(() => page.close()); globalThis.MutationObserver = original; },
  };
}

test('quick transfer hands the native drop the whole stored item, so the lock can recognise it', () => {
  const f = appFixture();
  try {
    f.app.setModuleEnabled('quickTransferEnabled', true);
    f.storage.getRoot().querySelector('.item').dispatchEvent(new f.page.MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true, shiftKey: true, button: 0 }));
    assert.equal(f.dropped.length, 1);
    const { from, data } = f.dropped[0];
    assert.equal(from, 'Storage');
    assert.equal(data.index, 5); assert.equal(data.count, 1); assert.equal(data.ITID, 1201);
    f.lockCategory('other');
    assert.equal(f.guard.check('cart', [data]), '', 'a weapon is not mistaken for another category');
    f.lockCategory('weapon');
    assert.match(f.guard.check('cart', [data]), /物品1201.*已上锁/);
  } finally { f.cleanup(); }
});

test('costume and shadow gear keep their category when storage and cart updates omit the location', () => {
  const describe = text => ({ identifiedDescriptionName: text });
  const f = appFixture({
    19000: describe('系列 : ^777777时装^000000 防御: 0\n位置 : 头上'), 19001: describe('类型 : 服饰装备 防御 : 0\n位置 : 头中'),
    24000: describe('系列 : ^777777影子装备^000000\n位置 : 武器'), 24001: describe('系列 : 影之装备\n位置 : 铠甲'), 24002: describe('系列 : 影子盾牌'),
    2301: describe('系列 : 铠甲 防御 : 10\n位置 : 铠甲'), 5750: { ...describe('系列 : 头盔 防御: 12\n位置 : 头上'), identifiedDisplayName: '影子工艺' },
  });
  try {
    const refused = ids => ids.filter(ITID => f.guard.check('vending', [{ index: 1, ITID, type: 4, count: 1 }]));
    f.lockCategory('costume');
    assert.deepEqual(refused([19000, 19001, 24000, 24001, 24002, 2301, 5750]), [19000, 19001]);
    f.lockCategory('costume', false); f.lockCategory('shadow');
    assert.deepEqual(refused([19000, 19001, 24000, 24001, 24002, 2301, 5750]), [24000, 24001, 24002]);
    f.lockCategory('shadow', false); f.lockCategory('equipment');
    assert.deepEqual(refused([19000, 19001, 24000, 24001, 24002, 2301, 5750]), [2301, 5750]);
    f.lockCategory('shadow');
    assert.match(f.guard.check('vending', [{ index: 1, ITID: 24001, type: 12, count: 1 }]), /已上锁/, 'the client also knows a separate shadow gear type');
    f.lockCategory('shadow', false);
    assert.match(f.guard.check('vending', [{ index: 1, ITID: 19000, type: 4, count: 1, location: 256 }]), /已上锁/, 'the location sent by the server wins');
  } finally { f.cleanup(); }
});
