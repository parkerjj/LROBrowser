import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { claimAssistantKeys, isAssistantInput } from '../src/assistant/lro-assistant-input.mjs';
import { createKeyboardWalk } from '../src/assistant/lro-keyboard-walk.mjs';

const SPEED = 150;
function fixture({ enabled = true, walls = [], latency = 0, speed = SPEED } = {}) {
  const dom = new JSDOM('<!doctype html><body><canvas id="roRenderer"></canvas></body>', { url: 'https://assistant.test/', pretendToBeVisual: true });
  const page = dom.window, moves = [], hotkeys = [];
  let now = 1000, interval = null, reply = null;
  page.performance.now = () => now;
  page.setInterval = (run, ms) => { interval = { run, ms, next: now + ms }; return 1; };
  page.clearInterval = () => { interval = null; };
  const entity = { position: [50, 50], walk: { speed, path: [], index: 0, total: 0 } };
  const session = { Entity: entity, FreezeUI: false, Playing: true }, camera = { angle: [230, 0] }, map = { loading: false };
  const blockedCells = new Set(walls.map(String));
  const ground = { width: 200, height: 200, TYPE: { WALKABLE: 1 }, getCellType: (x, y) => blockedCells.has(`${x},${y}`) ? 0 : 1 };
  const control = { accept: true, ignored: 0, lroWalkTo(x, y) { if (!control.accept) return false; if (entity.position.map(Math.round).join() === [x, y].join()) { control.ignored++; return true; } moves.push([x, y]); reply = { at: now + latency, x, y }; return true; } };
  // 最简的服务器：走完当前格后按新终点直线走。
  function route({ x, y }) {
    const start = entity.walk.index < entity.walk.total ? [entity.walk.path[entity.walk.index], entity.walk.path[entity.walk.index + 1]] : entity.position.map(Math.round);
    const path = [...start]; let [cx, cy] = start;
    while (cx !== x || cy !== y) { cx += Math.sign(x - cx); cy += Math.sign(y - cy); path.push(cx, cy); }
    entity.walk = { speed, path, index: entity.position[0] === start[0] && entity.position[1] === start[1] ? 2 : 0, total: path.length };
  }
  function walkFor(ms) {
    const { walk, position } = entity;
    while (ms > 0 && walk.index < walk.total) {
      const dx = walk.path[walk.index] - position[0], dy = walk.path[walk.index + 1] - position[1], need = Math.hypot(dx, dy) * speed;
      if (need > ms) { position[0] += dx * ms / need; position[1] += dy * ms / need; return; }
      position[0] = walk.path[walk.index]; position[1] = walk.path[walk.index + 1]; walk.index += 2; ms -= need;
    }
  }
  const modules = { 'Engine/SessionStorage': session, 'Renderer/Camera': camera, 'Renderer/Map/Altitude': ground, 'Renderer/MapRenderer': map, 'Controls/MapControl': control };
  const assistant = { gameplayVisible: true, getAmdModule: name => modules[name] ?? null };
  const walk = createKeyboardWalk({ page, assistant, claimKeys: claim => claimAssistantKeys(page, claim) });
  walk.setEnabled(enabled);
  page.addEventListener('keydown', event => { if (!isAssistantInput(event)) hotkeys.push(event.code); }, true);
  const key = (type, code, init = {}) => (page.document.activeElement || page.document.body).dispatchEvent(new page.KeyboardEvent(type, { code, bubbles: true, composed: true, ...init }));
  return {
    page, moves, hotkeys, entity, session, camera, map, control, modules, assistant, walk,
    down: (code, init) => key('keydown', code, init), up: code => key('keyup', code),
    run(ms) {
      for (let end = now + ms; now < end;) {
        now += 10; walkFor(10);
        if (reply && now >= reply.at) { route(reply); reply = null; }
        if (interval && now >= interval.next) { interval.next = now + interval.ms; interval.run(); }
      }
    },
    idle: () => interval === null, cleanup: () => page.close(),
  };
}

test('a quick tap moves exactly one cell and never triggers the skill hotkey', () => {
  const f = fixture();
  try {
    f.down('KeyW'); f.run(40); f.up('KeyW'); f.run(1000);
    assert.deepEqual(f.moves, [[50, 51]]);
    assert.deepEqual(f.hotkeys, []);
    assert.equal(f.idle(), true, 'nothing keeps running afterwards');
  } finally { f.cleanup(); }
});

test('holding a key keeps walking without pauses and releasing stops within two cells', () => {
  for (const latency of [0, 80, 250]) {
    const f = fixture({ latency });
    try {
      f.down('KeyD'); f.run(3000);
      const sent = f.moves.length, x = f.entity.position[0];
      assert.ok(sent <= 7, `about two requests a second, got ${sent}`);
      assert.ok(x - 50 > (3000 - 100 - 50 - latency) / SPEED - 1, `no pauses at ${latency}ms, reached ${x}`);
      f.up('KeyD'); f.run(3000);
      assert.ok(f.entity.position[0] - x <= 2 + (200 + latency) / SPEED, `stops soon at ${latency}ms`);
      assert.ok(f.entity.position[0] >= x, 'never walks back');
      assert.equal(f.idle(), true);
    } finally { f.cleanup(); }
  }
});

test('slow characters brake too: the stop never names the cell the client already counts as reached', () => {
  for (const speed of [150, 250, 300, 400]) for (let extra = 0; extra < 500; extra += 40) {
    const f = fixture({ speed });
    try {
      f.down('KeyD'); f.run(1500 + extra); const x = f.entity.position[0]; f.up('KeyD'); f.run(4000);
      assert.equal(f.control.ignored, 0, `${speed}ms per cell, released after ${1500 + extra}ms`);
      assert.ok(f.entity.position[0] - x <= 2 + 250 / speed, `${speed}ms per cell went on for ${f.entity.position[0] - x} cells`);
    } finally { f.cleanup(); }
  }
});

test('walking works with the minimap hidden and stops for the character list', () => {
  const f = fixture();
  try {
    f.assistant.gameplayVisible = false; f.down('KeyW'); f.run(400); assert.ok(f.moves.length > 0); assert.deepEqual(f.hotkeys, []); f.up('KeyW'); f.run(1000);
    f.session.Playing = false; f.down('KeyW'); assert.deepEqual(f.hotkeys, ['KeyW']);
  } finally { f.cleanup(); }
});

test('a release is noticed after focus moved into an assistant window, and Cmd ends the walk', () => {
  for (const end of [f => { const box = f.page.document.createElement('div'); box.dataset.lroAssistantRoot = 'true'; box.tabIndex = 0; f.page.document.body.append(box); box.focus(); f.up('KeyD'); },
    f => f.down('MetaLeft', { key: 'Meta', metaKey: true })]) {
    const f = fixture();
    try { f.down('KeyD'); f.run(1000); end(f); f.run(600); assert.equal(f.idle(), true); const sent = f.moves.length; f.run(2000); assert.equal(f.moves.length, sent); } finally { f.cleanup(); }
  }
});

test('releasing before the server answers still brakes', () => {
  const f = fixture({ latency: 300 });
  try {
    f.down('KeyD'); f.run(150); f.up('KeyD'); f.run(4000);
    assert.ok(f.entity.position[0] <= 54, `stopped at ${f.entity.position[0]}`);
  } finally { f.cleanup(); }
});

test('two keys walk diagonally, opposite keys cancel out, and the camera turns the directions', () => {
  const f = fixture();
  try {
    f.down('KeyW'); f.down('KeyD'); f.run(150);
    assert.deepEqual(f.moves[0].map(value => value - 50), [6, 6]);
    f.up('KeyW'); f.up('KeyD'); f.run(2000); f.moves.length = 0;
    f.down('KeyA'); f.down('KeyD'); f.run(1000);
    assert.deepEqual(f.moves, []);
    f.up('KeyA'); f.up('KeyD'); f.run(500);
    f.entity.position = [50, 50]; f.camera.angle[1] = 90;
    f.down('KeyW'); f.run(150);
    assert.deepEqual(f.moves.at(-1), [44, 50]);
  } finally { f.cleanup(); }
});

test('walls stop the walk and corners are not cut', () => {
  const f = fixture({ walls: [[50, 53], [51, 50]] });
  try {
    f.down('KeyW'); f.run(1500);
    assert.deepEqual(f.moves, [[50, 52]], 'the last free cell, asked for once');
    f.up('KeyW'); f.run(500);
    f.entity.position = [50, 50]; f.entity.walk.total = 0; f.moves.length = 0;
    f.down('KeyW'); f.down('KeyD'); f.run(1000);
    assert.deepEqual(f.moves, []);
  } finally { f.cleanup(); }
});

test('typing, modifiers, dialogs, hotkey recording and a disabled switch leave the keys to the game', () => {
  const f = fixture();
  try {
    const expectPassed = (why, init) => { f.hotkeys.length = 0; f.down('KeyW', init); f.run(400); f.up('KeyW'); assert.deepEqual(f.hotkeys, ['KeyW'], why); assert.deepEqual(f.moves, [], why); };
    const host = f.page.document.createElement('div'); f.page.document.body.append(host);
    const input = f.page.document.createElement('input'); host.attachShadow({ mode: 'open' }).append(input); input.focus();
    expectPassed('typing in a window'); input.blur();
    const chat = f.page.document.createElement('div'); chat.setAttribute('contenteditable', 'true'); chat.tabIndex = 0; f.page.document.body.append(chat); chat.focus();
    expectPassed('typing in the chat box'); chat.blur();
    for (const modifier of ['ctrlKey', 'altKey', 'shiftKey', 'metaKey', 'isComposing']) expectPassed(modifier, { [modifier]: true });
    f.modules['UI/Components/ShortCutOption/ShortCutOption'] = { isCapturing: true };
    expectPassed('recording a hotkey'); delete f.modules['UI/Components/ShortCutOption/ShortCutOption'];
    const box = f.page.document.createElement('div'); f.page.document.body.append(box);
    f.modules['UI/Components/NpcMenu/NpcMenu'] = { _host: box, getRoot: () => box, __active: true };
    expectPassed('an NPC menu'); delete f.modules['UI/Components/NpcMenu/NpcMenu'];
    f.session.FreezeUI = true; expectPassed('a frozen interface'); f.session.FreezeUI = false;
    f.walk.setEnabled(false); expectPassed('switched off');
  } finally { f.cleanup(); }
});

test('a dialog, map change, lost focus or ground click ends the walk even while the key stays down', () => {
  const cases = {
    dialog: f => { const box = f.page.document.createElement('div'); f.page.document.body.append(box); f.modules['UI/Components/NpcBox/NpcBox'] = { _host: box, getRoot: () => box, __active: true }; },
    'map change': f => { f.map.loading = true; f.run(100); f.map.loading = false; },
    blur: f => f.page.dispatchEvent(new f.page.Event('blur')),
    'ground click': f => f.page.document.querySelector('canvas').dispatchEvent(new f.page.MouseEvent('mousedown', { button: 0, bubbles: true })),
    'switched off': f => f.walk.setEnabled(false),
  };
  for (const [name, stop] of Object.entries(cases)) {
    const f = fixture();
    try {
      f.down('KeyW'); f.run(1000); const sent = f.moves.length;
      stop(f); f.run(400);
      const after = f.moves.length; assert.ok(after - sent <= (name === 'blur' ? 1 : 0), name);
      f.down('KeyW', { repeat: true }); f.run(2000);
      assert.equal(f.moves.length, after, `${name}: auto-repeat does not start again`);
      assert.equal(f.idle(), true, name);
    } finally { f.cleanup(); }
  }
});

test('sitting or an unreachable native entry sends nothing and does not get stuck', () => {
  const f = fixture();
  try {
    f.control.accept = false; f.down('KeyW'); f.run(1000); assert.deepEqual(f.moves, []);
    f.control.accept = true; f.run(300); assert.ok(f.moves.length > 0, 'walks once standing');
    f.up('KeyW'); f.run(2000); assert.equal(f.idle(), true);
  } finally { f.cleanup(); }
});
