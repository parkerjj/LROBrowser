import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createShopVisit } from '../src/assistant/lro-shop-visit.mjs';
import { createStandardAssistant } from '../src/assistant/lro-assistant-standard.mjs';
import { createAssistantPacketBus } from '../src/assistant/lro-assistant-packets.mjs';

const RECORD = { shop: '便宜卖 药水', vendorName: '卖家甲', shopId: '', map: 'prontera.gat', x: 150, y: 120 };

function fixture(overrides = {}) {
  let now = 0, timer = null;
  const page = { performance: { now: () => now }, setInterval: callback => { timer = callback; return 1; }, clearInterval: () => { timer = null; } };
  const f = {
    page, sent: [], opened: [], reports: [], vendors: [], here: { identity: '1:2', map: 'payon', x: 10, y: 10, loading: false }, enabled: true, busy: '',
    vendor: (extra = {}) => { const entity = { GID: 77, position: [150, 120], title: '便宜卖 药水', display: { name: '卖家甲' }, onRoomEnter() { f.opened.push(this); }, ...extra }; return entity; },
    step(ms = 250) { for (const end = now + ms; now < end;) { now += 250; timer?.(); } },
    arrive(extra = {}) { Object.assign(f.here, { map: 'prontera', x: 150, y: 120, loading: false }, extra); },
    waiting: () => timer !== null, last: () => f.reports.at(-1),
  };
  f.visit = createShopVisit({ page, context: () => ({ ...f.here }), teleport: target => { f.sent.push(target); return true; }, vendors: () => f.vendors,
    titleOf: entity => entity.title, normalizeTitle: value => String(value || '').trim(), unavailable: () => f.enabled ? f.busy : '请先启用商店功能',
    report: (text, tone) => f.reports.push([text, tone]), ...overrides });
  return f;
}

test('travels once, waits for the map, then opens the exact shop once', () => {
  const f = fixture();
  f.visit.start(RECORD);
  assert.deepEqual(f.sent, [{ map: 'prontera', x: 150, y: 120 }]);
  f.visit.start(RECORD);
  assert.equal(f.sent.length, 1, 'a second click does not send again');
  f.here.loading = true; f.vendors = [f.vendor()]; f.step(1000);
  assert.equal(f.opened.length, 0, 'nothing is opened while the map loads');
  f.arrive(); f.vendors = []; f.step(1000);
  f.vendors = [f.vendor()]; f.step(5000);
  assert.equal(f.opened.length, 1);
  assert.equal(f.waiting(), false);
  assert.equal(f.last()[1], 'ok');
});

test('a shop already in view is opened without travelling', () => {
  const f = fixture();
  f.arrive({ x: 145, y: 118 }); f.vendors = [f.vendor()];
  f.visit.start(RECORD);
  assert.equal(f.sent.length, 0); assert.equal(f.opened.length, 1); assert.equal(f.waiting(), false);
});

test('never opens a shop that differs from the record', () => {
  for (const [name, change, record, message] of [
    ['closed', null, {}, /收摊/],
    ['renamed', { title: '便宜卖 药水 2' }, {}, /便宜卖 药水 2.*不符/],
    ['partial name', { title: '便宜卖' }, {}, /不符/],
    ['next cell', { position: [151, 120] }, {}, /收摊/],
    ['another owner with the same name', { display: { name: '卖家乙' } }, {}, /不符/],
    ['another shop ID', {}, { shopId: '78' }, /不符/],
  ]) {
    const f = fixture();
    f.visit.start({ ...RECORD, ...record }); f.arrive();
    f.vendors = change ? [f.vendor(change)] : [];
    f.step(20000);
    assert.equal(f.opened.length, 0, name); assert.equal(f.waiting(), false, name);
    assert.match(f.last()[0], message, name); assert.equal(f.last()[1], 'error', name);
  }
});

test('two matching shops on one cell are left to the player', () => {
  const f = fixture();
  f.visit.start(RECORD); f.arrive(); f.vendors = [f.vendor(), f.vendor({ GID: 78 })]; f.step(20000);
  assert.equal(f.opened.length, 0); assert.match(f.last()[0], /多家/);
});

test('waits for the owner name before opening, and gives up when it never comes', () => {
  const f = fixture();
  f.arrive(); f.vendors = [f.vendor({ display: { name: '' } })];
  f.visit.start(RECORD); f.step(2000);
  assert.equal(f.opened.length, 0);
  f.vendors[0].display.name = '卖家甲'; f.step();
  assert.equal(f.opened.length, 1);
  const g = fixture();
  g.arrive(); g.vendors = [g.vendor({ display: { name: '' } })];
  g.visit.start(RECORD); g.step(20000);
  assert.equal(g.opened.length, 0); assert.equal(g.waiting(), false); assert.match(g.last()[0], /店主/); assert.equal(g.last()[1], 'error');
  const h = fixture();
  h.arrive(); h.vendors = [h.vendor({ display: { name: '' } })];
  h.visit.start({ ...RECORD, vendorName: '' });
  assert.equal(h.opened.length, 1, 'a record without an owner is checked by name and place only');
});

test('never teleports when the player already stands at the stall or can see its cell', () => {
  for (const [name, place, vendors, message] of [
    ['closed', { x: 151, y: 120 }, () => [], /收摊/],
    ['another shop took the place', { x: 151, y: 120 }, f => [f.vendor({ title: '别家' })], /别家.*不符/],
    ['two shops with the same name', { x: 151, y: 120 }, f => [f.vendor(), f.vendor({ GID: 78 })], /多家/],
    ['another shop seen from a distance', { x: 140, y: 120 }, f => [f.vendor({ title: '别家' })], /别家.*不符/],
  ]) {
    const f = fixture();
    f.arrive(place); f.vendors = vendors(f);
    f.visit.start(RECORD); f.step(20000);
    assert.equal(f.sent.length, 0, name); assert.equal(f.opened.length, 0, name); assert.equal(f.waiting(), false, name);
    assert.match(f.last()[0], message, name); assert.equal(f.last()[1], 'error', name);
  }
});

test('a shop that closes while its owner name is awaited is reported as gone, not as a failed trip', () => {
  const f = fixture();
  f.arrive({ x: 140, y: 120 }); f.vendors = [f.vendor({ display: { name: '' } })];
  f.visit.start(RECORD); f.step(1000); f.vendors = []; f.step(20000);
  assert.equal(f.opened.length, 0); assert.equal(f.waiting(), false); assert.match(f.last()[0], /收摊/);
});

test('a teleport that throws is reported and leaves nothing running', () => {
  const f = fixture({ teleport() { throw new Error('接口异常'); } });
  f.visit.start(RECORD);
  assert.match(f.last()[0], /接口异常/); assert.equal(f.last()[1], 'error'); assert.equal(f.waiting(), false);
});

test('stops when travel fails, the character changes, or the visit is no longer allowed', () => {
  for (const [name, change, message] of [
    ['refused by the server', () => {}, /没有到达/],
    ['wrong place on the same map', f => f.arrive({ x: 10, y: 10 }), /没有到达/],
    ['character changed', f => f.arrive({ identity: '1:3' }), /角色/],
    ['back to character select', f => { f.here.identity = ''; f.step(); assert.equal(f.waiting(), false, 'stops at once'); f.arrive({ identity: '1:2' }); }, /重新进入/],
    ['KE started', f => { f.busy = 'KE 正在自动挂机'; f.arrive(); }, /KE/],
    ['module off', f => { f.enabled = false; f.arrive(); }, /启用/],
  ]) {
    const f = fixture();
    f.visit.start(RECORD); f.vendors = [f.vendor()]; change(f); f.step(20000);
    assert.equal(f.opened.length, 0, name); assert.equal(f.waiting(), false, name); assert.match(f.last()[0], message, name);
  }
});

test('does not start without a usable place, outside the game, or while refused', () => {
  const f = fixture();
  for (const record of [{ map: '未知地图' }, { x: null }, { x: 0, y: 0 }, { x: 1.5 }, { shop: '' }]) {
    assert.equal(f.visit.canVisit({ ...RECORD, ...record }), false, JSON.stringify(record));
    f.visit.start({ ...RECORD, ...record });
  }
  assert.equal(f.visit.canVisit(RECORD), true);
  f.busy = 'KE 正在自动挂机'; f.visit.start(RECORD); assert.match(f.last()[0], /KE/);
  f.busy = ''; f.here.identity = ''; f.visit.start(RECORD); assert.match(f.last()[0], /进入游戏/);
  assert.equal(f.sent.length, 0); assert.equal(f.opened.length, 0);
});

test('cancel stops waiting and never opens afterwards', () => {
  const f = fixture();
  f.visit.start(RECORD); f.visit.cancel(); f.arrive(); f.vendors = [f.vendor()]; f.step(20000);
  assert.equal(f.opened.length, 0); assert.equal(f.waiting(), false);
});

test('the market row offers the visit, uses the native teleport and refuses while KE is on auto', async () => {
  const dom = new JSDOM('<!doctype html><html><body><canvas id="roRenderer"></canvas></body></html>', { url: 'https://assistant.test/', pretendToBeVisual: true });
  const page = dom.window, original = globalThis.MutationObserver; globalThis.MutationObserver = page.MutationObserver;
  try {
    const values = new Map(), sent = [];
    const modules = new Map([
      ['Engine/SessionStorage', { AID: 100, GID: 200, Character: { GID: 200, name: '测试角色' }, Entity: { GID: 200, position: [50, 50] } }],
      ['DB/DBManager', { getItemInfo: () => ({}), getMapName: () => '斐扬' }], ['Renderer/EntityManager', { get: () => null, forEach() {} }],
      ['Renderer/MapRenderer', { currentMap: 'payon' }], ['Network/NetworkManager', { sendPacket: packet => sent.push({ ...packet }) }],
      ['Network/PacketStructure', { ZC: {}, CZ: { PRIVATE_AIRSHIP_REQUEST: class {} } }],
      ['UI/Components/Inventory/Inventory', { list: [], ui: { is: () => false }, setItems() {}, addItem() {}, removeItem() {} }],
    ]);
    const app = createStandardAssistant({ page, modules, subscribePackets: createAssistantPacketBus().subscribe,
      storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
        profile: 'lastro-2x', async flush() {}, async switchProfile(next) { this.profile = next; } } });
    app.gameplayVisible = true;
    const record = { ...RECORD, id: 'a"1', source: 'manual', seller: '', itemName: '红色药水', price: 10, quantity: 1, lastSeenAt: new Date().toISOString() };
    app.records = [record];
    const results = app.shadow.querySelector('.results');
    const draw = html => { const box = page.document.createElement('div'); box.innerHTML = html; results.replaceChildren(...box.childNodes); return results.querySelector('.market-visit'); };
    assert.equal(draw(app.renderRow({ ...record, x: null }, false)), null);
    let highlighted = 0; app.highlightShop = () => { highlighted++; };
    page.KoreEngine = { state: { runtimeStatus: { aiMode: 'auto' } } };
    draw(app.renderRow(record, false)).click();
    assert.equal(sent.length, 0);
    assert.match(app.shadow.querySelector('.shop-visit-status').textContent, /KE/);
    page.KoreEngine.state.runtimeStatus.aiMode = 'manual';
    draw(app.renderRow(record, false)).click();
    assert.deepEqual(sent, [{ mapname: 'prontera', x: 150, y: 120, type: 1, itemid: 14527 }]);
    assert.equal(highlighted, 0, 'the button does not also start the old guide');
    app.shopVisit.cancel();
    const status = () => app.shadow.querySelector('.shop-visit-status').textContent, visit = () => { draw(app.renderRow(record, false)).click(); return status(); };
    page.KoreEngine.state.recovery = { stage: 'awaiting-world' };
    assert.match(visit(), /KE/, 'KE is restoring itself');
    page.KoreEngine.state.recovery.stage = 'idle'; app.bountyTravel.pending = { identity: 'x' };
    assert.match(visit(), /已有传送/); app.bountyTravel.pending = null;
    const store = page.document.createElement('div'); page.document.body.append(store);
    modules.set('UI/Components/NpcStore/NpcStore', { _host: store, getRoot: () => store, __active: true });
    assert.match(visit(), /关闭当前商店/);
    modules.delete('UI/Components/NpcStore/NpcStore');
    assert.equal(sent.length, 1, 'every refusal happens before anything is sent');
    let stopped = 0; const { cancel } = app.shopVisit; app.shopVisit.cancel = () => { stopped++; cancel(); };
    await app.switchProfile('lastro-3x');
    assert.equal(stopped, 1, 'changing servers stops the visit');
  } finally { page.queueMicrotask(() => page.close()); globalThis.MutationObserver = original; }
});
