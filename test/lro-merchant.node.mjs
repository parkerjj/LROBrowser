import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createMerchant } from '../src/assistant/lro-merchant.mjs';
import { createStandardAssistant } from '../src/assistant/lro-assistant-standard.mjs';
import { createAssistantPacketBus } from '../src/assistant/lro-assistant-packets.mjs';

const potion = (extra = {}) => ({ index: 2, ITID: 501, type: 0, count: 300, IsIdentified: 1, ...extra });
const knife = (extra = {}) => ({ index: 5, ITID: 1201, type: 5, count: 1, IsIdentified: 1, ...extra });

function fixture() {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://assistant.test/', pretendToBeVisual: true });
  const page = dom.window, values = new Map(), timers = [];
  page.setTimeout = run => timers.push(run); page.clearTimeout = id => { timers[id - 1] = null; };
  const player = { action: 0, ACTION: { SIT: 2 } };
  const session = { AID: 100, Character: { GID: 200 }, Entity: player };
  const cart = { list: [potion(), knife()] };
  const vending = { isOpen: false, filled: [], refuse: '', lroFill(rows, title) { if (vending.refuse) return vending.refuse; vending.filled.push({ rows, title }); return ''; } };
  const shopBox = page.document.createElement('div'); shopBox.style.display = 'none'; page.document.body.append(shopBox);
  const shop = { _host: shopBox, getRoot: () => shopBox };
  shopBox.getBoundingClientRect = () => ({ width: 10, height: 10 }); shopBox.append(page.document.createElement('div')); shopBox.firstChild.getBoundingClientRect = () => ({ width: 10, height: 10 });
  const skills = { level: 10, used: [], getSkillById: id => id === 41 && skills.level ? { level: skills.level } : null, useSkillID: id => skills.used.push(id) };
  const modules = { 'Engine/SessionStorage': session, 'UI/Components/OnPushCart/OnPushCart': cart, 'UI/Components/Vending/Vending': vending,
    'UI/Components/VendingShop/VendingShop': shop, 'UI/Components/SkillList/SkillList': skills };
  const assistant = { gameplayVisible: true, getAmdModule: name => modules[name] ?? null, restoreWindowPosition() {} };
  const guard = { check: null }, market = [];
  let writes = true;
  const merchant = createMerchant({
    page, assistant, guard, storageKey: 'shop', records: () => market,
    readJson: (key, fallback) => values.has(key) ? JSON.parse(values.get(key)) : fallback,
    writeJson: (key, value) => { if (writes) values.set(key, JSON.stringify(value)); return writes; },
    createWindow: () => {
      const host = page.document.createElement('div'), shadow = host.attachShadow({ mode: 'open' }), body = page.document.createElement('div');
      shadow.append(body); page.document.body.append(host); return { host, shadow, body };
    },
    focusWindow() {}, describe: item => ({ name: item.ITID === 501 ? '红色药水' : `${item.RefiningLevel ? `+${item.RefiningLevel} ` : ''}短剑`, detail: '' }),
  });
  merchant.setEnabled(true);
  const body = () => merchant.window.body, row = name => [...body().querySelectorAll('.row')].find(node => node.textContent.includes(name));
  const f = {
    page, session, cart, vending, skills, assistant, guard, market, merchant, values, timers, body, row, modules, failWrites() { writes = false; },
    status: () => body().querySelector('.status').textContent,
    click: action => body().querySelector(`[data-action="${action}"]`).dispatchEvent(new page.MouseEvent('click', { bubbles: true })),
    set(node, value) { if (node.type === 'checkbox') node.checked = value; else node.value = value; node.dispatchEvent(new page.Event('change', { bubbles: true })); },
    choose(name, price, count = '') { f.set(row(name).querySelector('[data-field="on"]'), true); f.set(row(name).querySelector('.price'), price); f.set(row(name).querySelector('.count'), count); },
    title: value => f.set(body().querySelector('.title'), value),
    tab: name => body().querySelector(`[data-tab="${name}"]`).dispatchEvent(new page.MouseEvent('click', { bubbles: true })),
    showShop: shown => { shopBox.style.display = shown ? '' : 'none'; },
    saved: () => JSON.parse(values.get(`shop:${session.AID}:${session.Character.GID}`) || '{"sessions":[]}'),
    list: (...items) => ({ AID: 100, itemList: items }), cleanup: () => page.close(),
  };
  return f;
}
const onSale = (item, price, count = item.count) => ({ ...item, price, count });

test('one click opens the stall window with the vending skill and fills exactly what was chosen', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.choose('红色药水', '50', '120'); f.choose('短剑', '9000'); f.title(' 杂货 ');
    assert.match(f.body().querySelector('.summary').textContent, /已选 2 \/ 12 种，挂牌总额 15,000 Z$/);
    f.click('fill');
    assert.deepEqual(f.skills.used, [41]); assert.deepEqual(f.vending.filled, []);
    f.click('fill'); assert.deepEqual(f.skills.used, [41], 'a second click does not use the skill again');
    f.vending.isOpen = true; f.merchant.receive('open', { itemcount: 12 });
    assert.deepEqual(f.vending.filled, [{ title: '杂货', rows: [{ index: 2, ITID: 501, count: 120, price: 50 }, { index: 5, ITID: 1201, count: 1, price: 9000 }] }]);
    assert.match(f.status(), /点“开店”/);
    f.click('fill'); assert.equal(f.vending.filled.length, 2, 'an open window is filled directly'); assert.equal(f.skills.used.length, 1);
  } finally { f.cleanup(); }
});

test('typing a price and clicking the button right away is not lost to a redraw', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.vending.isOpen = true; f.title('店'); f.set(f.row('短剑').querySelector('[data-field="on"]'), true);
    const button = f.body().querySelector('[data-action="fill"]'), price = f.row('短剑').querySelector('.price');
    f.set(price, '9000');
    assert.equal(f.body().querySelector('[data-action="fill"]'), button); assert.equal(f.row('短剑').querySelector('.price'), price);
  } finally { f.cleanup(); }
});

test('incomplete or impossible entries are explained and nothing is filled', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.vending.isOpen = true;
    const refused = pattern => { f.click('fill'); assert.match(f.status(), pattern); assert.deepEqual(f.vending.filled, []); };
    refused(/先勾选/); f.choose('红色药水', ''); refused(/店名/); f.title('店'); refused(/「红色药水」的单价/);
    for (const price of ['0', '1.5', '1,000', '2147483648']) { f.choose('红色药水', price); refused(/单价/); }
    f.choose('红色药水', '50', '301'); refused(/数量要填 1 到 300/);
    f.choose('红色药水', '50'); f.guard.check = action => action === 'vending' ? '「红色药水」已上锁' : ''; refused(/已上锁/); f.guard.check = null;
    f.showShop(true); refused(/正在摆摊/); f.showShop(false);
    f.vending.refuse = '这次最多可以摆 3 种商品。'; refused(/最多可以摆 3 种/); f.vending.refuse = '';
    f.vending.isOpen = false; f.session.Entity.action = 2; refused(/站起来/); f.session.Entity.action = 0;
    f.skills.level = 0; refused(/没有学会/); assert.deepEqual(f.skills.used, []);
    f.skills.level = 1; f.cart.list = [1, 2, 3, 4].map(n => potion({ index: n, ITID: 500 + n * 10 })); f.merchant.sync();
    for (const box of [...f.body().querySelectorAll('[data-field="on"]')]) f.set(box, true);
    refused(/最多摆 3 种/);
  } finally { f.cleanup(); }
});

test('a price that looks like a typo needs a second click, and editing it asks again', () => {
  const f = fixture();
  try {
    f.market.push({ itemId: '501', price: 100, lastSeenAt: new Date().toISOString() });
    f.merchant.open(); f.vending.isOpen = true; f.title('店'); f.choose('红色药水', '10');
    f.click('fill'); assert.deepEqual(f.vending.filled, []); assert.match(f.body().querySelector('.warnings').textContent, /红色药水.*10.*100/);
    f.choose('红色药水', '11'); assert.equal(f.body().querySelector('.warnings').textContent, '');
    f.click('fill'); assert.deepEqual(f.vending.filled, [], 'the earlier confirmation was for another price');
    f.click('fill'); assert.equal(f.vending.filled[0].rows[0].price, 11);
  } finally { f.cleanup(); }
});

test('a cart that changed since the player looked is never filled', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.title('店'); f.choose('红色药水', '50'); f.vending.isOpen = true;
    f.cart.list[0].count = 100; f.click('fill');
    assert.deepEqual(f.vending.filled, []); assert.match(f.status(), /刚有变化/); assert.match(f.row('红色药水').textContent, /× 100/);
    f.vending.isOpen = false; f.click('fill'); f.cart.list[0].count = 90; f.vending.isOpen = true; f.merchant.receive('open', {});
    assert.deepEqual(f.vending.filled, []); assert.match(f.status(), /刚有变化/);
  } finally { f.cleanup(); }
});

test('no answer to the skill gives up, and a window opened later stays untouched', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.title('店'); f.choose('红色药水', '50'); f.click('fill'); f.timers.at(-1)();
    assert.match(f.status(), /没有等到/);
    f.vending.isOpen = true; f.merchant.receive('open', {}); assert.deepEqual(f.vending.filled, []);
  } finally { f.cleanup(); }
});

test('changing anything while the window is still opening cancels that order', () => {
  const edits = { price: f => f.choose('红色药水', '5000'), title: f => f.title('新店名'), template: f => { f.body().querySelector('.template').value = '一号'; f.click('apply'); },
    'typing, not finished': f => { const price = f.row('红色药水').querySelector('.price'); price.value = '500'; price.dispatchEvent(new f.page.Event('input', { bubbles: true })); } };
  for (const [name, change] of Object.entries(edits)) {
    const f = fixture();
    try {
      f.merchant.open(); f.title('店'); f.choose('红色药水', '50'); f.body().querySelector('.template-name').value = '一号'; f.click('save-template');
      f.click('fill'); change(f); assert.match(f.status(), /重新点/, name);
      f.vending.isOpen = true; f.merchant.receive('open', {}); assert.deepEqual(f.vending.filled, [], name);
      f.click('fill'); assert.equal(f.vending.filled.length, 1, name);
    } finally { f.cleanup(); }
  }
});

test('a price that could not be saved is put back on screen instead of filling another one', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.vending.isOpen = true; f.title('店'); f.choose('红色药水', '600'); f.failWrites();
    f.set(f.row('红色药水').querySelector('.price'), '6000');
    assert.match(f.status(), /保存失败/); assert.equal(f.row('红色药水').querySelector('.price').value, '600');
    f.set(f.row('红色药水').querySelector('[data-field="on"]'), false); assert.equal(f.row('红色药水').querySelector('[data-field="on"]').checked, true);
    f.title('别的'); assert.equal(f.body().querySelector('.title').value, '店');
  } finally { f.cleanup(); }
});

test('applying a template drops the price warning of the earlier entries', () => {
  const f = fixture();
  try {
    f.market.push({ itemId: '501', price: 100, lastSeenAt: new Date().toISOString() });
    f.merchant.open(); f.vending.isOpen = true; f.title('店'); f.choose('红色药水', '100'); f.body().querySelector('.template-name').value = '一号'; f.click('save-template');
    f.choose('红色药水', '10'); f.click('fill'); assert.notEqual(f.body().querySelector('.warnings').textContent, '');
    f.body().querySelector('.template').value = '一号'; f.click('apply');
    assert.equal(f.body().querySelector('.warnings').textContent, ''); assert.equal(f.body().querySelector('[data-action="fill"]').textContent, '填入开店窗口');
  } finally { f.cleanup(); }
});

test('prices, title and templates are remembered per character; identical pieces stay separate', () => {
  const f = fixture();
  try {
    f.cart.list = [knife(), knife({ index: 6 }), potion({ IsIdentified: 0 })];
    f.merchant.open(); f.title('店'); const [first, second] = f.body().querySelectorAll('.price'); f.set(first, '100'); f.set(second, '200');
    assert.equal(f.row('红色药水').querySelector('[data-field="on"]').disabled, true);
    f.set(f.body().querySelectorAll('[data-field="on"]')[1], false); f.set(f.body().querySelectorAll('[data-field="on"]')[2], true);
    f.body().querySelector('.template-name').value = '一号'; f.click('save-template'); assert.match(f.status(), /已保存/);
    f.cart.list = [knife({ index: 8 }), knife({ index: 9 })]; f.merchant.sync();
    assert.deepEqual([...f.body().querySelectorAll('.price')].map(node => node.value), ['100', '200']);
    f.set(f.body().querySelectorAll('.price')[1], '5'); f.set(f.body().querySelectorAll('[data-field="on"]')[1], false); f.title('别的');
    f.body().querySelector('.template').value = '一号'; f.click('apply');
    assert.deepEqual([...f.body().querySelectorAll('.price')].map(node => node.value), ['100', '200']);
    assert.equal(f.body().querySelector('.title').value, '店');
    f.cart.list = [knife()]; f.merchant.sync(); f.body().querySelector('.template').value = '一号'; f.click('apply'); assert.match(f.status(), /手推车里没有：短剑/);
    f.body().querySelector('.template').value = '一号'; f.click('remove-template'); assert.equal(f.saved().templates.length, 0);
    f.session.Character.GID = 201; f.merchant.open(); assert.equal(f.body().querySelector('.title').value, ''); assert.equal(f.body().querySelector('.price').value, '');
  } finally { f.cleanup(); }
});

test('switching characters refreshes the window instead of writing into the new character', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.title('甲的店'); const stale = f.body().querySelector('.title');
    f.session.Character.GID = 201; f.set(stale, '还是甲'); assert.equal(f.saved().title, undefined); assert.equal(f.body().querySelector('.title').value, '');
    f.session.Character.GID = 200; f.merchant.sync(); assert.equal(f.body().querySelector('.title').value, '甲的店');
  } finally { f.cleanup(); }
});

test('search and the unpriced filter only hide rows', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.choose('红色药水', '50');
    const query = f.body().querySelector('.query'); query.value = '短'; query.dispatchEvent(new f.page.Event('input', { bubbles: true }));
    assert.equal(f.row('红色药水').hidden, true); assert.match(f.body().querySelector('.summary').textContent, /已选 1/);
    query.value = ''; query.dispatchEvent(new f.page.Event('input', { bubbles: true })); f.set(f.body().querySelector('.unpriced'), true);
    assert.equal(f.row('红色药水').hidden, true); assert.equal(f.row('短剑').hidden, false);
  } finally { f.cleanup(); }
});

test('the ledger follows the server: opening, sales, closing', () => {
  const f = fixture();
  try {
    f.modules['UI/Components/Vending/Vending']._shopname = '杂货';
    f.merchant.receive('open', {}); f.showShop(true); f.merchant.receive('listing', f.list(onSale(potion(), 50, 100), onSale(knife(), 9000)));
    f.merchant.receive('sold', { index: 2, count: 30 }); f.merchant.receive('sold', { index: 2, count: 999 }); f.merchant.sync(); f.merchant.sync(); f.merchant.sync();
    let [session] = f.saved().sessions; assert.equal(session.title, '杂货'); assert.equal(session.ended, 0); assert.deepEqual(session.items.map(item => item.remaining), [70, 1]);
    f.merchant.open(); f.tab('sales'); assert.match(f.body().textContent, /营业中/); assert.match(f.body().textContent, /今天成交 30 件，1,500 Z/); assert.match(f.body().textContent, /已售 30 \/ 100/);
    f.showShop(false); f.merchant.sync(); assert.equal(f.saved().sessions[0].ended, 0); f.merchant.sync();
    [session] = f.saved().sessions; assert.equal(session.reason, '已收摊'); assert.match(f.body().textContent, /已收摊/);
    f.merchant.receive('sold', { index: 2, count: 1 }); assert.equal(f.saved().sessions[0].sales.length, 1);
    f.merchant.receive('listing', { AID: 999, itemList: [onSale(potion(), 1)] }); assert.equal(f.saved().sessions.length, 1, 'somebody else');
  } finally { f.cleanup(); }
});

test('leaving with an open stall keeps it pending; the server list or the player settles it', () => {
  const f = fixture();
  try {
    const open = () => { f.merchant.receive('open', {}); f.showShop(true); f.merchant.receive('listing', f.list(onSale(potion(), 50, 100), onSale(knife(), 9000))); };
    const leave = () => { f.assistant.gameplayVisible = false; f.showShop(false); for (let n = 0; n < 4; n++) f.merchant.sync(); f.session.Entity = { action: 0, ACTION: { SIT: 2 } }; f.assistant.gameplayVisible = true; for (let n = 0; n < 4; n++) f.merchant.sync(); };
    open(); leave();
    assert.equal(f.saved().sessions[0].ended, 0); assert.equal(f.saved().sessions[0].sales.length, 0, 'nothing is assumed sold');
    f.showShop(true); f.merchant.receive('listing', f.list(onSale(potion(), 50, 40)));
    assert.deepEqual(f.saved().sessions[0].sales.map(sale => [sale.count, sale.source]), [[60, 'offline'], [1, 'offline']]); assert.equal(f.saved().sessions.length, 1);
    leave(); f.cart.list = [potion({ count: 230 })];
    f.merchant.open(); assert.match(f.body().textContent, /待核对 1/); f.tab('sales'); assert.match(f.body().textContent, /销量待核对/);
    f.click('start-settle'); const input = f.body().querySelector('.settle'); assert.equal(input.value, '10', '300 in the cart, 60 already booked, 230 left');
    input.value = '41'; f.click('settle'); assert.match(f.status(), /0 到剩余数量/); assert.equal(f.saved().sessions[0].ended, 0);
    input.value = '10'; f.click('settle'); const [session] = f.saved().sessions;
    assert.equal(session.reason, '已按手推车核对'); assert.deepEqual(session.sales.at(-1).count, 10); assert.equal(f.body().querySelector('.settle'), null);
  } finally { f.cleanup(); }
});

test('opening another stall in the same visit closes the previous record, not the pending offline one', () => {
  const f = fixture();
  try {
    const open = price => { f.merchant.receive('open', {}); f.showShop(true); f.merchant.receive('listing', f.list(onSale(potion(), price, 100))); };
    open(50); f.session.Entity = { action: 0 }; f.merchant.sync(); f.merchant.sync();
    open(60); open(70);
    assert.deepEqual(f.saved().sessions.map(session => [session.items[0].price, session.reason]), [[50, ''], [60, '已收摊'], [70, '']]);
  } finally { f.cleanup(); }
});

test('a new stall with the very same goods is not mistaken for the pending offline one', () => {
  const f = fixture();
  try {
    const open = () => { f.merchant.receive('open', {}); f.showShop(true); f.merchant.receive('listing', f.list(onSale(potion(), 50, 100))); };
    open(); f.session.Entity = { action: 0 }; f.merchant.sync(); open();
    assert.equal(f.saved().sessions.length, 2); f.merchant.receive('sold', { index: 2, count: 80 }); f.cart.list = [potion({ count: 220 })];
    f.merchant.open(); f.tab('sales'); f.click('start-settle');
    assert.equal(f.body().querySelector('.settle').value, '', 'those 80 are already booked on the new stall');
  } finally { f.cleanup(); }
});

test('switched off it neither records nor fills, and failed saves are reported', () => {
  const f = fixture();
  try {
    f.merchant.open(); f.title('店'); f.choose('红色药水', '50'); f.click('fill'); f.merchant.setEnabled(false);
    f.vending.isOpen = true; f.merchant.receive('open', {}); f.merchant.receive('listing', f.list(onSale(potion(), 50)));
    assert.deepEqual(f.vending.filled, []); assert.deepEqual(f.saved().sessions, []); assert.equal(f.merchant.window.host.hidden, true);
    f.merchant.setEnabled(true); f.merchant.open(); f.failWrites(); f.choose('红色药水', '60'); assert.match(f.status(), /保存失败/);
  } finally { f.cleanup(); }
});

test('the assistant wires the switch, the window and the server packets together', () => {
  const dom = new JSDOM('<!doctype html><body><canvas id="roRenderer"></canvas></body>', { url: 'https://assistant.test/', pretendToBeVisual: true });
  const page = dom.window, original = globalThis.MutationObserver; globalThis.MutationObserver = page.MutationObserver;
  try {
    const values = new Map(), bus = createAssistantPacketBus(), ZC = {};
    for (const name of ['NOTIFY_ACT', 'OPENSTORE', 'PC_PURCHASE_MYITEMLIST', 'PC_PURCHASE_MYITEMLIST2', 'DELETEITEM_FROM_MCSTORE', 'DELETEITEM_FROM_MCSTORE2']) ZC[name] = function () {};
    const knives = knife({ RefiningLevel: 7, slot: { card1: 4001, card2: 0, card3: 0, card4: 0 }, Options: [undefined, { index: 5, value: 10, param: 0 }] });
    const modules = new Map([
      ['Engine/SessionStorage', { AID: 100, GID: 200, Character: { GID: 200, name: '测试' }, Entity: { GID: 200, position: [1, 1], life: {}, display: {} } }],
      ['DB/DBManager', { getItemInfo: id => ({ identifiedDisplayName: id === 4001 ? '波利卡片' : '短剑' }), getItemName: () => '短剑', getMapName: () => '', getJobName: () => '' }],
      ['DB/Items/Randomoption', { 5: '攻击力 +%d' }], ['Renderer/EntityManager', { get: () => null, forEach() {} }], ['Renderer/MapRenderer', { currentMap: 'prontera' }],
      ['Network/PacketStructure', { ZC }], ['Core/Client', { loadFile(_path, _ok, fail) { fail?.(); } }],
      ['UI/Components/Equipment/Equipment', { equip() {}, unEquip() {}, getItems: () => [], ui: { is: () => false } }],
      ['UI/Components/Inventory/Inventory', { list: [], ui: { is: () => false }, setItems() {}, addItem() {}, removeItem() {} }],
      ['UI/Components/OnPushCart/OnPushCart', { list: [knives] }],
    ]);
    const app = createStandardAssistant({ page, modules, subscribePackets: bus.subscribe,
      storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } });
    app.gameplayVisible = true;
    assert.equal(app.settings.merchantEnabled, false, 'off by default'); assert.equal(app.settings.keyboardWalkEnabled, false);
    app.setModuleEnabled('merchantEnabled', true); app.renderModuleManager();
    const line = [...app.shadow.querySelectorAll('.manager-module')].find(node => node.textContent.includes('开店助手'));
    line.querySelector('button').click();
    const text = app.merchant.window.body.textContent; assert.match(text, /\+7 短剑 × 1/); assert.match(text, /波利卡片/); assert.match(text, /攻击力 \+10/);
    const emit = (name, packet) => { for (const phase of ['before', 'after']) bus.emit(ZC[name], packet, phase); };
    emit('OPENSTORE', { itemcount: 3 }); emit('PC_PURCHASE_MYITEMLIST2', { AID: 100, itemList: [{ ...knives, price: 9000 }, onSale(potion(), 50, 10)] }); emit('DELETEITEM_FROM_MCSTORE2', { index: 2, count: 3 });
    const saved = JSON.parse([...values].find(([key]) => key.includes(':merchant:v1:100:200'))[1]);
    assert.deepEqual(saved.sessions[0].sales.map(sale => sale.count), [3], 'booked once although the packet is seen before and after');
  } finally { page.queueMicrotask(() => page.close()); globalThis.MutationObserver = original; }
});
