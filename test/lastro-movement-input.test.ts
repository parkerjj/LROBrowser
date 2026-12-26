// @vitest-environment jsdom
import vm from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractRuntimeNode, extractVendorRegion, readVendorSource } from './helpers/vendor-runtime';
import { readHistoricalRuntime } from './helpers/historical-runtime';

const vendor = readVendorSource();
type MovementInput = { request(): boolean; stop(): void; cancel(): void };
type MovementInputOptions = {
  getTarget: () => { x: number; y: number } | null;
  getContext: () => { map?: unknown; player?: unknown } | null;
  canMove: (target: { x: number; y: number }, phase: string) => boolean;
  sendMove: (target: { x: number; y: number }) => boolean | void;
  onManualMove?: () => void;
  onError?: (error: unknown) => void;
  clock?: { setTimeout(callback: () => void, delay: number): unknown; clearTimeout(id: unknown): void };
  now?: () => number;
};
const createLastroMovementInput = new Function(`return (${extractRuntimeNode(vendor, {
  region: 'src/Engine/MapEngine.js', kind: 'function', name: 'createLastroMovementInput',
})})`)() as (options: MovementInputOptions) => MovementInput;
const refreshLastroGroundInput = new Function(`return (${extractRuntimeNode(vendor, {
  kind: 'assignment', name: 'refreshLastroGroundInput',
})})`)() as (event: MouseEvent, deps: {
  mouse: { screen: { x: number; y: number }; world: { x: number; y: number; z: number }; intersect: boolean; state: number; MOUSE_STATE: { USESKILL: number } };
  canvas: HTMLCanvasElement; ready: boolean; pick(point: Int16Array): boolean; getHeight(x: number, y: number): number;
  refreshEntity?: () => void; onError?: (error: unknown) => void;
}) => boolean;

const dispose: (() => void)[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => { dispose.splice(0).forEach(fn => fn()); vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren(); });
const clock = { setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>) };
function inputFixture() {
  const state = { target: { x: 10, y: 20 }, map: 'prontera', player: {}, ready: true };
  const send = vi.fn<(target: { x: number; y: number }) => boolean>(() => true), cancelNavigation = vi.fn(), error = vi.fn();
  const input = createLastroMovementInput({ getTarget: () => state.target, getContext: () => ({ map: state.map, player: state.player }),
    canMove: () => state.ready, sendMove: send, onManualMove: cancelNavigation, onError: error, clock, now: () => Date.now() });
  return { input, state, send, cancelNavigation, error };
}

describe('manual movement input scheduler', () => {
  it('accepts the first click at time zero and retains a quick second click after release', () => {
    const f = inputFixture(); expect(f.input.request()).toBe(true); f.input.stop();
    vi.advanceTimersByTime(100); f.state.target = { x: 30, y: 40 }; f.input.request(); f.input.stop();
    f.state.target = { x: 90, y: 90 }; vi.advanceTimersByTime(99); expect(f.send).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1); expect(f.send.mock.calls.map(call => call[0])).toEqual([{ x: 10, y: 20 }, { x: 30, y: 40 }]);
    vi.advanceTimersByTime(1000); expect(f.send).toHaveBeenCalledTimes(2);
  });
  it('coalesces rapid clicks to the latest valid destination while retaining 200ms packet spacing', () => {
    const f = inputFixture(); f.input.request(); f.input.stop();
    for (const x of [20, 30, 40]) { vi.advanceTimersByTime(50); f.state.target = { x, y: 5 }; f.input.request(); f.input.stop(); }
    vi.advanceTimersByTime(50); expect(f.send.mock.calls.map(call => call[0])).toEqual([{ x: 10, y: 20 }, { x: 40, y: 5 }]);
    expect(f.cancelNavigation).toHaveBeenCalledTimes(4);
  });
  it('does not replace a queued valid click with an invalid picker result', () => {
    const f = inputFixture(); f.input.request(); f.input.stop(); vi.advanceTimersByTime(50);
    f.state.target = { x: 30, y: 40 }; f.input.request(); f.input.stop(); f.state.target = { x: -1, y: -1 };
    expect(f.input.request()).toBe(false); vi.advanceTimersByTime(150);
    expect(f.send).toHaveBeenLastCalledWith({ x: 30, y: 40 });
  });
  it('preserves the native 500ms held-button repeat and stops repetition on release', () => {
    const f = inputFixture(); f.input.request(); f.state.target = { x: 30, y: 40 };
    vi.advanceTimersByTime(499); expect(f.send).toHaveBeenCalledOnce(); vi.advanceTimersByTime(1);
    expect(f.send).toHaveBeenLastCalledWith({ x: 30, y: 40 }); f.input.stop(); vi.advanceTimersByTime(2000);
    expect(f.send).toHaveBeenCalledTimes(2);
  });
  it.each(['map', 'player', 'freeze', 'cancel'])('cancels pending input after %s changes', change => {
    const f = inputFixture(); f.input.request(); f.input.stop(); vi.advanceTimersByTime(50); f.state.target.x = 30; f.input.request();
    if (change === 'map') f.state.map = 'geffen';
    if (change === 'player') f.state.player = {};
    if (change === 'freeze') f.state.ready = false;
    if (change === 'cancel') f.input.cancel();
    vi.advanceTimersByTime(1000); expect(f.send).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it('recovers errors without leaving a held repeat or sending a later stale request', () => {
    const f = inputFixture(); f.send.mockImplementation(() => { throw new Error('offline socket is closed'); });
    expect(f.input.request()).toBe(false); expect(f.error).toHaveBeenCalledOnce(); vi.advanceTimersByTime(1000); expect(f.send).toHaveBeenCalledOnce();
  });
  it('does not depend on renderer/server time for click throttling', () => {
    const f = inputFixture(); f.input.request(); f.input.stop(); vi.advanceTimersByTime(100); f.state.target.x = 30; f.input.request(); f.input.stop();
    vi.advanceTimersByTime(100); expect(f.send).toHaveBeenCalledTimes(2);
  });
});

function region(path: string) {
  return extractVendorRegion(path, vendor);
}
const runtime = ['src/Engine/MapEngine.js', 'src/Controls/MapControl.js', 'src/Renderer/MapRenderer.js'].map(region).join('\n');
interface NativeParts { functions: Map<string, string>; factory: string; init: string; hover: string; setMap: string; navigate: string; renderMap: string; }
function extract(source: string): NativeParts {
  const file = ts.createSourceFile('Native.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), functions = new Map<string, string>();
  let factory = '', init = '', hover = '', setMap = '', navigate = '', renderMap = '';
  const names = new Set(['onRequestWalk', 'onRequestStopWalk', 'walkIntervalProcess', 'checkFreeCell', 'isFreeCell', 'onMouseDown', 'onMouseUp', 'onMouseUpCapture', 'onMapChange', 'cleanGameUI', 'lroWalkTo']);
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && names.has(node.name?.text || '')) functions.set(node.name!.text, node.getText(file));
    if (ts.isVariableStatement(node) && node.declarationList.declarations.some(decl => decl.name.getText(file) === 'refreshLastroGroundInput')) functions.set('ground', node.getText(file));
    if (ts.isBinaryExpression(node) && node.left.getText(file) === 'MapControl._lastroMovementInput') factory = node.getText(file) + ';';
    if (ts.isBinaryExpression(node) && node.left.getText(file) === 'Navigation.navigateTo') navigate = node.getText(file) + ';';
    if (ts.isMethodDeclaration(node)) {
      if (node.name.getText(file) === 'init' && node.body?.getText(file).includes('Mobile.init')) init = 'MapControl.init = function() ' + node.body.getText(file) + ';';
      if (node.name.getText(file) === '_setupMouseMode') hover = 'component._setupMouseMode = function() ' + node.body!.getText(file) + ';';
      if (node.name.getText(file) === 'setMap') setMap = 'MapRenderer.setMap = function(mapname) ' + node.body!.getText(file) + ';';
      if (node.name.getText(file) === 'onRender') renderMap = 'MapRenderer.onRender = function(tick, gl) ' + node.body!.getText(file) + ';';
    }
    ts.forEachChild(node, visit);
  }
  visit(file); return { functions, factory, init, hover, setMap, navigate, renderMap };
}
const parts = extract(runtime);
const upstream = readHistoricalRuntime('movement-input-upstream');
const baselineParts = extract(upstream.engine + '\n' + upstream.control + '\nclass MapControl {\n' + upstream.init + '\n}');
parts.functions.set('ground', `const ${extractRuntimeNode(vendor, { kind: 'assignment', name: 'refreshLastroGroundInput' })};`);
parts.functions.set('cancelMovement', extractRuntimeNode(vendor, {
  region: 'src/Renderer/Entity/EntityWalk.js', kind: 'function', name: 'lastroCancelMovement',
}));
parts.functions.set('vendingActive', extractRuntimeNode(vendor, { kind: 'function', name: 'lastroVendingShoppingActive' }));
parts.functions.set('closeVending', extractRuntimeNode(vendor, { kind: 'function', name: 'lastroCloseVendingShopping' }));
const hoverParts = extract(region('src/UI/GUIComponent.js'));
const navigationParts = extract(region('src/UI/Components/Navigation/Navigation.js'));
const eventsRuntime = region('src/Core/Events.js');
const managerFile = ts.createSourceFile('EntityManager.js', region('src/Renderer/EntityManager.js'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const managerForEach = managerFile.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'forEach')!.getText(managerFile);
const managerPicker = managerFile.statements.filter(node => ts.isFunctionDeclaration(node) && ['intersect', 'sortByPriority'].includes(node.name?.text || '')).map(node => node.getText(managerFile)).join('\n');
const entityControlSource = region('src/Controls/EntityControl.js');
function entityControlMethods(source: string): Record<string, string> {
  const file = ts.createSourceFile('EntityControl.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const methods: Record<string, string> = {};
  function visit(node: ts.Node) {
    if (ts.isMethodDeclaration(node)) methods[node.name.getText(file)] = 'function() ' + node.body!.getText(file);
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'lastroCanPassPlayerClick') methods.lastroCanPassPlayerClick = node.getText(file);
    ts.forEachChild(node, visit);
  }
  visit(file); return methods;
}
const pcMethods = entityControlMethods(entityControlSource);
const baselinePCMethods = entityControlMethods('class EntityControl {\n' + upstream.pc + '\n}');
const pcMouseDown = pcMethods.onMouseDown!;
interface OccupancyEntity { objecttype: number; position: number[]; constructor: { TYPE_EFFECT: number; TYPE_UNIT: number; TYPE_TRAP: number }; }
function occupant(x: number, y: number, objecttype = 0): OccupancyEntity {
  return { objecttype, position: [x, y], constructor: { TYPE_EFFECT: 9, TYPE_UNIT: 10, TYPE_TRAP: 11 } };
}

function movementFixture(actualEvents?: 'current' | 'previous', oldSide = false) {
  const source = oldSide ? baselineParts : parts;
  const canvas = document.createElement('canvas'), overlay = document.createElement('div'); document.body.append(canvas, overlay);
  const calls: string[] = [], sent: { dest?: number[]; kind: string }[] = [];
  const player = { position: [1, 1], action: 0, ACTION: { SIT: 1, DIE: 2 }, headDir: 0, direction: 0,
    attack_range: 1, isOverWeight: false, lookTo: vi.fn(), constructor: { TYPE_EFFECT: 9, TYPE_UNIT: 10, TYPE_TRAP: 11 } };
  const session = { Entity: player as typeof player | null, FreezeUI: false, moveAction: null, autoFollow: false, TouchTargeting: false,
    captchaGetIdOnEntityClick: false, captchaGetIdOnFloorClick: false, mapState: { isPVP: false, isGVG: false } };
  const mouse = { screen: { x: 5, y: 5, width: 300, height: 300 }, world: { x: 10, y: 20, z: 0 }, intersect: true, state: 0, MOUSE_STATE: { NORMAL: 0, USESKILL: 2 } };
  const map = { currentMap: 'prontera.gat', loading: false, setMap: vi.fn<(name: string) => void>(), onLoad: () => {}, onRender: (() => {}) as (tick: number, gl: object) => void };
  const keys = { SHIFT: false, ALT: false, CTRL: false }, renderer = { tick: 1000, canvas };
  let pickTarget: { x: number; y: number } | null = { x: 30, y: 40 }, free: ((x: number, y: number) => boolean) = () => true;
  const altitude = { width: 300, height: 300, TYPE: { WALKABLE: 1 }, getCellType: (x: number, y: number) => x >= 0 && y >= 0 && x < 300 && y < 300 && free(x, y) ? 1 : 0,
    getCellHeight: () => 2, intersect: vi.fn((_view: unknown, _projection: unknown, point: Int16Array) => {
      if (!pickTarget) return false; point[0] = pickTarget.x; point[1] = pickTarget.y; return true;
    }) };
  const control = { onRequestWalk: () => {}, onRequestStopWalk: () => {}, _lastroMovementInput: undefined as MovementInput | undefined, init: () => {} };
  const cleanup: (() => void)[] = [];
  function listen(target: Window | Document, type: string, handler: EventListener, options?: boolean) {
    target.addEventListener(type, handler, options); cleanup.push(() => target.removeEventListener(type, handler, options));
  }
  let hidden = false;
  const camera = { modelView: [], projection: [], action: { active: false }, rotate: vi.fn() };
  let overEntity: unknown = null;
  const entityManager = { getFocusEntity: () => null, getOverEntity: () => overEntity, setFocusEntity: vi.fn(),
    setOverEntity: vi.fn((entity: unknown) => { overEntity = entity; }), intersect: vi.fn<() => unknown>(() => null), forEach: vi.fn() };
  const entities: OccupancyEntity[] = [];
  const component = { _host: overlay, getRoot: () => overlay, mouseMode: 0, _setupShadowCursorEvents: vi.fn(), _setupMouseMode: () => {}, focus: vi.fn() };
  class Move { dest = [0, 0]; kind = 'move2'; }
  class LegacyMove extends Move { kind = 'move'; }
  class Direction { kind = 'direction'; }
  const context = vm.createContext({ document: { addEventListener: (type: string, handler: EventListener) => listen(document, type, handler), get hidden() { return hidden; } },
    window: { addEventListener: (type: string, handler: EventListener, options?: boolean) => listen(window, type, handler, options) },
    Date, performance: { now: () => Date.now() }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Events: clock, Mouse: mouse, MapControl: control, MapRenderer: map,
    SessionStorage_default: session, KEYS: keys, Renderer: renderer, Altitude: altitude, Camera: camera,
    EntityManager: entityManager, Entity: { TYPE_EFFECT: 9, TYPE_TRAP: 11 }, Controls_default: { noctrl: false, noshift: false },
    Navigation_default: { clear: vi.fn(() => calls.push('navigation')) },
    LastROTools: { _lastroPanels: { cancelRoute: vi.fn(() => calls.push('tools')) }, _lastroQuestRoute: { cancel: vi.fn(() => calls.push('quest')) } },
    PacketVerManager_default: { value: 20211103 }, PACKET: { CZ: { REQUEST_MOVE: LegacyMove, REQUEST_MOVE2: Move, CHANGE_DIRECTION: Direction, CHANGE_DIRECTION2: Direction } },
    Network: { sendPacket: vi.fn((packet: Move) => { sent.push({ kind: packet.kind, dest: packet.dest ? [...packet.dest] : undefined }); calls.push('packet'); }) },
    SkillTargetSelection_default: { onMapMouseDown: vi.fn(() => true) }, Mobile: { init: vi.fn() },
    Cursor: { ACTION: { DEFAULT: 0, ROTATE: 1, ATTACK: 2, LOCK: 3 }, setType: vi.fn() }, AIDriver: { setmsg: vi.fn() },
    _rightClickPosition: new Int16Array(2), _walkTimer: null, _walkLastTick: 0,
    onMouseWheel: vi.fn(), onDragOver: vi.fn(), onDrop$6: vi.fn(), onAutoFollow: vi.fn(),
    component, GUIComponent: { MouseMode: { STOP: 0, CROSS: 1 } }, _Cursor: { ACTION: { DEFAULT: 0 }, setType: vi.fn() }, _EntityManager: entityManager,
    WhisperBox: { clearAll: vi.fn() }, console: { warn: vi.fn() },
    _list: entities,
  });
  const needed = ['onRequestWalk', 'onRequestStopWalk', 'walkIntervalProcess', 'checkFreeCell', 'isFreeCell', 'onMouseDown', 'onMouseUp', 'onMouseUpCapture', 'ground', 'cancelMovement', 'vendingActive', 'closeVending', 'lroWalkTo'];
  vm.runInContext(pcMethods.lastroCanPassPlayerClick!, context);
  if (actualEvents) vm.runInContext('function __esmMin(fn) { return () => fn(); }\n' + eventsRuntime + '\ninit_Events();', context);
  const factory = actualEvents === 'previous' ? source.factory.replace('clock: globalThis', 'clock: Events') : source.factory;
  vm.runInContext(managerForEach + '\nEntityManager.forEach = forEach;\n' + needed.map(name => source.functions.get(name) || '').join('\n') + '\n' + factory
    + '\nMapControl.onRequestWalk=onRequestWalk; MapControl.onRequestStopWalk=onRequestStopWalk;\n' + source.init + '\n' + hoverParts.hover, context);
  control.init();
  dispose.push(() => { control._lastroMovementInput?.cancel(); cleanup.forEach(fn => fn()); });
  const down = (target: HTMLElement = canvas, x = 100, y = 120) => target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: x, clientY: y }));
  const up = (target: HTMLElement = canvas) => target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
  return { context, control, mouse, map, session, keys, renderer, altitude, calls, sent, component, entityManager, entities, canvas, overlay, down, up,
    setPick: (target: typeof pickTarget) => { pickTarget = target; }, setFree: (predicate: typeof free) => { free = predicate; }, setHidden: (value: boolean) => { hidden = value; } };
}

function renderMovementFrame(f: ReturnType<typeof movementFixture>) {
  const tiles: number[][] = [];
  const draw = { render() {} };
  Object.assign(f.context, {
    PostProcess: { prepare() {}, render() {} }, Map_default: { fog: false },
    Ground_default: draw, Effects_default: { spam() {} }, Sky_default: draw, Models_default: draw,
    AnimatedModels_default: draw, GR2ModelRenderer_default: draw, ScreenEffectManager: draw, EffectManager: draw,
    Water_default: draw, Damage: draw, SignboardManager: draw, Sounds_default: draw, MemoryManager: { clean() {} },
    GridSelector_default: { render(_gl: unknown, _view: unknown, _projection: unknown, _fog: unknown, x: number, y: number) { tiles.push([x, y]); } },
    _pos$6: new Uint16Array(2),
  });
  Object.assign(f.map, { fog: { use: false }, light: null });
  Object.assign(f.context.Cursor, { getActualType: () => 0, ACTION: { DEFAULT: 0, NOWALK: 13 } });
  Object.assign(f.entityManager, draw); Object.assign(f.context.Camera, { update() {} });
  vm.runInContext(parts.renderMap, f.context);
  return { tiles, render: () => f.map.onRender(Date.now(), {}) };
}

function vendingSign(f: ReturnType<typeof movementFixture>) {
  f.context.__esmMin = (fn: () => void) => fn;
  f.context.init_UIManager = f.context.init_GUIComponent = () => {};
  f.context.UIManager = { addComponent: (component: unknown) => component };
  f.context.GUIComponent = Object.assign(function () { return f.component; }, { MouseMode: { STOP: 0, CROSS: 1 } });
  vm.runInContext(['html?raw', 'css?raw', 'js'].map(extension => region('src/UI/Components/EntityRoom/EntityRoom.' + extension)).join('\n')
    + '\ninit_EntityRoom$1();', f.context);
  const sign = f.context.EntityRoom as { render(): string; onAppend(): void; onEnter(): void };
  f.overlay.innerHTML = sign.render(); sign.onAppend(); f.component._setupMouseMode();
  sign.onEnter = () => { f.sent.push({ kind: 'shop' }); };
  return f.overlay.querySelector('button')!;
}

function friendlyPCFixture(baseline = false) {
  const f = movementFixture(undefined, baseline);
  const methods = baseline ? baselinePCMethods : pcMethods;
  const nativeControls = vm.runInContext('({' + ['onMouseOver', 'onMouseDown', 'onFocus', 'canAttackEntity', 'onContextMenu']
    .map(name => name + ':' + methods[name]).join(',') + '})', f.context) as Record<string, (this: unknown) => boolean>;
  const pc = {
    ...occupant(100, 100), GID: 555, GUID: 0,
    constructor: { TYPE_PC: 0, TYPE_EFFECT: 9, TYPE_UNIT: 10, TYPE_TRAP: 11 },
    display: { name: 'friend', load: 1, TYPE: { NONE: 0, LOADING: 1, COMPLETE: 2 } },
    attachments: { add: vi.fn() },
    onMouseOver: vi.fn((): void => { nativeControls.onMouseOver!.call(pc); }),
    onMouseDown: vi.fn((): boolean => nativeControls.onMouseDown!.call(pc)),
    onFocus: vi.fn((): boolean => nativeControls.onFocus!.call(pc)),
    canAttackEntity: vi.fn((): boolean => nativeControls.canAttackEntity!.call(pc)),
    onMouseUp: vi.fn(), onFocusEnd: vi.fn(),
    onContextMenu: vi.fn((): boolean => nativeControls.onContextMenu!.call(pc)),
  };
  const captcha = vi.fn(), floorCaptcha = vi.fn();
  Object.assign(f.context, { CaptchaSelector_default: { addPlayer: captcha, requestPlayersIds: floorCaptcha } });
  f.entityManager.intersect.mockReturnValue(pc); f.entityManager.setOverEntity(pc);
  return { ...f, pc, captcha, floorCaptcha };
}

describe('actual MapControl and MapEngine movement', () => {
  it('reproduces the original lost second click within its 200ms throttle', () => {
    const f = movementFixture(undefined, true); f.control.onRequestWalk(); f.control.onRequestStopWalk();
    f.renderer.tick += 100; f.mouse.world.x = 50; f.control.onRequestWalk(); f.control.onRequestStopWalk();
    vi.advanceTimersByTime(1000); expect(f.sent).toEqual([{ kind: 'move2', dest: [10, 20] }]);
  });

  it('sends the captured second click after release despite the old renderer tick moving backwards', () => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(100); f.setPick({ x: 60, y: 70 }); f.down(); f.up();
    f.renderer.tick = -100000; f.mouse.world.x = 200; f.mouse.world.y = 201; vi.advanceTimersByTime(100);
    expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }, { kind: 'move2', dest: [60, 70] }]);
    vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(2);
  });
  it.each(['previous', 'current'] as const)('keeps a released second ground click %s the render-event queue dependency', mode => {
    const f = movementFixture(mode);
    const events = f.context.Events as { process: (tick: number) => void };
    events.process(0); f.down(); f.up(); vi.advanceTimersByTime(100);
    f.setPick({ x: 60, y: 70 }); f.down(); f.up(); vi.advanceTimersByTime(100);
    // Before the fix, browser time alone cannot deliver this pending input.
    expect(f.sent).toHaveLength(mode === 'previous' ? 1 : 2);
    events.process(200);
    expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }, { kind: 'move2', dest: [60, 70] }]);
    vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(2);
  });
  it.each(['previous', 'current'] as const)('preserves packet spacing with a crowded render-event backlog in the %s factory', mode => {
    const f = movementFixture(mode);
    const events = f.context.Events as { setTimeout: (callback: () => void, delay: number) => void; process: (tick: number) => void };
    events.process(0); const processed = vi.fn();
    for (let index = 0; index < 1500; index++) events.setTimeout(processed, 150);
    f.down(); f.up(); vi.advanceTimersByTime(100); f.setPick({ x: 60, y: 70 }); f.down(); f.up();
    vi.advanceTimersByTime(99); expect(f.sent).toHaveLength(1); vi.advanceTimersByTime(1);
    events.process(200); expect(processed).toHaveBeenCalledTimes(256);
    expect(f.sent).toHaveLength(mode === 'previous' ? 1 : 2);
    // Native rendering keeps ownership of its own queue; input adds no queue work.
    while (processed.mock.calls.length < 1500) { vi.advanceTimersByTime(16); events.process(Date.now()); }
    expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }, { kind: 'move2', dest: [60, 70] }]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('walks to an assistant target with the pointer elsewhere, through the same checks and spacing as a click', () => {
    const f = movementFixture(), walk = (x: number, y: number) => vm.runInContext(`lroWalkTo(${x}, ${y})`, f.context) as boolean;
    f.mouse.intersect = false; f.mouse.state = f.mouse.MOUSE_STATE.USESKILL; Object.assign(f.session, { moveAction: {}, autoFollow: true });
    expect(walk(1, 5)).toBe(true); expect(f.sent).toEqual([{ kind: 'move2', dest: [1, 5] }]);
    expect(f.calls.slice(0, 3)).toEqual(['tools', 'quest', 'navigation']);
    expect(f.session).toMatchObject({ moveAction: null, autoFollow: false });
    vi.advanceTimersByTime(3000); expect(f.sent).toHaveLength(1);
    const player = f.session.Entity!;
    for (const action of [player.ACTION.SIT, player.ACTION.DIE]) { player.action = action; expect(walk(1, 9)).toBe(false); }
    player.action = 0; f.session.FreezeUI = true; expect(walk(1, 9)).toBe(false); f.session.FreezeUI = false;
    f.map.loading = true; expect(walk(1, 9)).toBe(false); f.map.loading = false;
    expect(f.sent).toHaveLength(1);
    // 之后点地面仍以鼠标位置为准。
    f.mouse.intersect = true; f.mouse.state = 0; f.down(); f.up(); expect(f.sent.at(-1)).toEqual({ kind: 'move2', dest: [30, 40] });
  });
  it('cancels both automated routes before clearing native navigation and requesting movement', () => {
    const f = movementFixture(); f.down();
    expect(f.calls.slice(0, 3)).toEqual(['tools', 'quest', 'navigation']); expect(f.calls.at(-1)).toBe('packet');
  });
  it('uses native GAT/occupied-cell search to select a walkable neighbour and never sends a solid wall', () => {
    const f = movementFixture(); f.setFree((x, y) => x === 29 && y === 39); f.down(); f.up();
    expect(f.sent).toEqual([{ kind: 'move2', dest: [29, 39] }]); vi.advanceTimersByTime(200);
    f.setFree(() => false); f.down(); f.up(); expect(f.sent).toHaveLength(1);
  });
  it('retains native free-cell order for crowds, rounded positions, exclusions, terrain, and map edges', () => {
    const baseline = movementFixture(undefined, true), optimized = movementFixture();
    const search = (fixture: ReturnType<typeof movementFixture>, x: number, y: number, range: number) =>
      vm.runInContext(`(() => { const out = [-1, -1]; return { found: checkFreeCell(${x}, ${y}, ${range}, out), out }; })()`, fixture.context);
    for (let seed = 1; seed <= 10; seed++) for (const [x, y] of [[30, 40], [0, 0], [299, 299]] as [number, number][]) {
      const entities = Array.from({ length: 120 }, (_, index) => occupant(
        x + ((index * 7 + seed) % 19) - 9 + (index % 2 ? 0.4 : 0.6),
        y + ((index * 11 + seed) % 19) - 9 + (index % 3 ? -0.4 : -0.6),
        [0, 3, 6, 9, 10, 11][index % 6]));
      for (const fixture of [baseline, optimized]) {
        fixture.entities.splice(0, fixture.entities.length, ...entities);
        fixture.setFree((cx, cy) => (cx * 3 + cy * 7 + seed) % 5 !== 0);
      }
      for (const position of [[1, 1], [200, 200]] as [number, number][]) {
        baseline.session.Entity!.position = [...position]; optimized.session.Entity!.position = [...position];
        for (const range of [0, 1, 3, 9]) expect(search(optimized, x, y, range)).toEqual(search(baseline, x, y, range));
      }
    }
  });

  it('selects only walkable unoccupied cells around rounded crowds and map edges', () => {
    const f = movementFixture();
    const search = (fixture: ReturnType<typeof movementFixture>, x: number, y: number, range: number) =>
      vm.runInContext(`(() => { const out = [-1, -1]; return { found: checkFreeCell(${x}, ${y}, ${range}, out), out }; })()`, fixture.context);
    for (let seed = 1; seed <= 10; seed++) for (const [x, y] of [[30, 40], [0, 0], [299, 299]] as [number, number][]) {
      const entities = Array.from({ length: 120 }, (_, index) => occupant(
        x + ((index * 7 + seed) % 19) - 9 + (index % 2 ? 0.4 : 0.6),
        y + ((index * 11 + seed) % 19) - 9 + (index % 3 ? -0.4 : -0.6),
        [0, 3, 6, 9, 10, 11][index % 6]));
      f.entities.splice(0, f.entities.length, ...entities);
      f.setFree((cx, cy) => (cx * 3 + cy * 7 + seed) % 5 !== 0);
      for (const position of [[1, 1], [200, 200]] as [number, number][]) {
        f.session.Entity!.position = [...position];
        for (const range of [0, 1, 3, 9]) {
          const result = search(f, x, y, range) as { found: boolean; out: number[] };
          if (!result.found) continue;
          const cx = result.out[0]!, cy = result.out[1]!;
          expect(cx).toBeGreaterThanOrEqual(0); expect(cy).toBeGreaterThanOrEqual(0);
          expect(cx).toBeLessThan(300); expect(cy).toBeLessThan(300);
          expect(Math.max(Math.abs(cx - x), Math.abs(cy - y))).toBeLessThanOrEqual(range);
          expect(f.altitude.getCellType(cx, cy) & f.altitude.TYPE.WALKABLE).not.toBe(0);
          expect(entities.some(entity => Math.round(entity.position[0]!) === cx && Math.round(entity.position[1]!) === cy
            && ![9, 10, 11].includes(entity.objecttype))).toBe(false);
        }
      }
    }
  });
  it('scans a packed crowd once instead of 1330 times while retaining the walkable target fallback', () => {
    const baseline = movementFixture(undefined, true), optimized = movementFixture();
    const crowd: OccupancyEntity[] = [];
    for (let x = 21; x <= 39; x++) for (let y = 31; y <= 49; y++) crowd.push(occupant(x, y));
    while (crowd.length < 1500) crowd.push(occupant(100 + crowd.length % 100, 200));
    for (const fixture of [baseline, optimized]) fixture.entities.push(...crowd);
    const oldScan = vi.spyOn(baseline.entityManager, 'forEach'), newScan = vi.spyOn(optimized.entityManager, 'forEach');
    const search = (fixture: ReturnType<typeof movementFixture>) => vm.runInContext('checkFreeCell(30, 40, 9, [])', fixture.context);
    expect(search(baseline)).toBe(false); expect(search(optimized)).toBe(false);
    expect(oldScan).toHaveBeenCalledTimes(1330); expect(newScan).toHaveBeenCalledOnce();
    optimized.down(); optimized.up(); vi.advanceTimersByTime(1000);
    expect(optimized.sent).toEqual([{ kind: 'move2', dest: [30, 40] }]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([20170201, 20211103])('keeps native MOVE selection at an occupied walkable corridor end for packet version %i', version => {
    const f = movementFixture();
    (f.context.PacketVerManager_default as { value: number }).value = version;
    // Include the current player: both usable corridor cells are occupied.
    f.entities.push(occupant(1, 1), occupant(2, 1));
    f.setFree((x, y) => y === 1 && (x === 1 || x === 2));
    f.mouse.world.x = 2; f.mouse.world.y = 1; f.setPick({ x: 2, y: 1 });
    f.down(); f.up(); vi.advanceTimersByTime(1000);
    expect(f.sent).toEqual([{ kind: version >= 20180307 ? 'move2' : 'move', dest: [2, 1] }]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('refreshes the crowd snapshot for each new click instead of keeping old occupied cells', () => {
    const f = movementFixture(); f.entities.push(occupant(30, 40)); f.down(); f.up();
    expect(f.sent[0]?.dest).toEqual([31, 41]);
    f.entities[0]!.position = [100, 100]; vi.advanceTimersByTime(200); f.down(); f.up();
    expect(f.sent[1]?.dest).toEqual([30, 40]);
  });
  it('does not scan the crowd when every candidate is an unwalkable terrain cell', () => {
    const f = movementFixture(); f.entities.push(...Array.from({ length: 1500 }, (_, index) => occupant(index % 300, 200)));
    f.setFree(() => false); const scan = vi.spyOn(f.entityManager, 'forEach'); f.down(); f.up();
    expect(scan).not.toHaveBeenCalled(); expect(f.sent).toHaveLength(0); expect(vi.getTimerCount()).toBe(0);
  });
  it('clears a stale player hover when the actual crowd picker sees empty ground, while retaining protected touch player clicks', () => {
    const f = movementFixture();
    const onMouseDown = vm.runInContext('(' + pcMouseDown + ')', f.context) as () => boolean;
    const players = Array.from({ length: 1500 }, (_, index) => ({ ...occupant(100 + index % 100, 200),
      GID: index + 1, depth: 1, action: 0, ACTION: { DIE: 2 }, remove_tick: 0,
      constructor: { TYPE_PC: 0, TYPE_EFFECT: 9, TYPE_UNIT: 10, TYPE_TRAP: 11 },
      boundingRect: { x1: 1, y1: 1, x2: 20, y2: 20 }, onMouseDown, onFocus: vi.fn(() => false),
      onMouseUp: vi.fn(), onFocusEnd: vi.fn(),
    }));
    f.entities.push(...players); f.entityManager.setOverEntity(players[0]);
    Object.assign(f.context, { _pickSortDirty: true, _pickList: [], _lastSupportPriority: false, _supportPriority: false,
      GraphicsSettings: { performanceMode: false }, Entity: { TYPE_PC: 0, PickingPriority: { Normal: { 0: 0 }, Support: { 0: 0 } } } });
    vm.runInContext(managerPicker + '\nEntityManager.intersect = intersect;', f.context);
    f.down(f.canvas, 170, 180); f.up();
    expect(f.entityManager.getOverEntity()).toBeNull(); expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }]);
    f.session.TouchTargeting = true;
    vi.advanceTimersByTime(200); f.down(f.canvas, 10, 10); f.up();
    expect(f.entityManager.getOverEntity()).toBe(players[99]); expect(f.sent).toHaveLength(1);
    expect(players[99]!.GID).toBe(100); expect(players.every(player => player.onFocus.mock.calls.length === 0)).toBe(true);
  });
  it('keeps legacy packet selection and the native seated/Shift direction action', () => {
    const f = movementFixture(); (f.context.PacketVerManager_default as { value: number }).value = 20170201; f.down(); f.up();
    expect(f.sent[0]?.kind).toBe('move'); f.keys.SHIFT = true; f.down(); f.up();
    expect(f.session.Entity?.lookTo).toHaveBeenCalledWith(30, 40); expect(f.sent.at(-1)?.kind).toBe('direction');
  });
  it.each(['loading', 'freeze', 'skill', 'dead', 'missing-player', 'bounds'])('retains the %s movement gate', mode => {
    const f = movementFixture();
    if (mode === 'loading') f.map.loading = true;
    if (mode === 'freeze') f.session.FreezeUI = true;
    if (mode === 'skill') f.mouse.state = 2;
    if (mode === 'dead') f.session.Entity!.action = 2;
    if (mode === 'missing-player') f.session.Entity = null;
    if (mode === 'bounds') f.setPick({ x: 300, y: 40 });
    f.down(); f.up(); vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(0);
  });
  it('updates the picker with actual click coordinates before native entity/floor handling', () => {
    const f = movementFixture(); f.down(f.canvas, 170, 180); f.up();
    expect(f.mouse.screen).toMatchObject({ x: 170, y: 180 }); expect(f.altitude.intersect).toHaveBeenCalledOnce();
    expect(f.entityManager.intersect).toHaveBeenCalledOnce(); expect(f.sent[0]?.dest).toEqual([30, 40]);
  });
  it('recovers a real GUI hover lock after hide only on a ground click, with no UI click-through', () => {
    const f = movementFixture(); f.component._setupMouseMode(); f.overlay.dispatchEvent(new MouseEvent('mouseenter'));
    expect(f.mouse.intersect).toBe(false); f.overlay.style.display = 'none';
    f.down(f.overlay); f.up(f.overlay); expect(f.mouse.intersect).toBe(false); expect(f.sent).toHaveLength(0);
    f.down(); f.up(); expect(f.mouse.intersect).toBe(true); expect(f.sent[0]?.dest).toEqual([30, 40]);
  });
  it('does not revive a ground hover lock beneath a frozen native dialog', () => {
    const f = movementFixture(); f.mouse.intersect = false; f.session.FreezeUI = true; f.down(); f.up();
    expect(f.mouse.intersect).toBe(false); expect(f.altitude.intersect).not.toHaveBeenCalled(); expect(f.sent).toHaveLength(0);
  });
  it('captures release even when an overlay swallows bubbling mouseup', () => {
    const f = movementFixture(); f.down(); f.overlay.addEventListener('mouseup', event => event.stopImmediatePropagation()); f.up(f.overlay);
    vi.advanceTimersByTime(1500); expect(f.sent).toHaveLength(1);
  });
  it('sends a captured released click after merely hovering a native UI, without resuming held repeats', () => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down(); f.up();
    f.component._setupMouseMode(); f.overlay.dispatchEvent(new MouseEvent('mouseenter')); expect(f.mouse.intersect).toBe(false);
    vi.advanceTimersByTime(150); expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }, { kind: 'move2', dest: [60, 70] }]);
    vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(2);
  });
  it('keeps following ground beneath a vending sign and after leaving it until release', () => {
    const f = movementFixture(), frames = renderMovementFrame(f), button = vendingSign(f);
    f.down(); f.overlay.dispatchEvent(new MouseEvent('mouseenter'));
    f.setPick({ x: 60, y: 70 }); frames.render(); vi.advanceTimersByTime(500);
    expect(frames.tiles.at(-1)).toEqual([60, 70]);
    expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }, { kind: 'move2', dest: [60, 70] }]);
    f.overlay.dispatchEvent(new MouseEvent('mouseleave'));
    f.setPick({ x: 80, y: 90 }); frames.render(); vi.advanceTimersByTime(500);
    expect(f.sent.at(-1)).toEqual({ kind: 'move2', dest: [80, 90] });
    button.addEventListener('mouseup', event => event.stopImmediatePropagation()); f.up(button);
    vi.advanceTimersByTime(1500); expect(f.sent).toHaveLength(3);
    button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(f.sent.at(-1)?.kind).toBe('shop');
  });
  it('keeps a held ground gesture ahead of NPC hover and modifier/skill cursor changes', () => {
    const f = movementFixture(), frames = renderMovementFrame(f);
    f.down(); f.keys.SHIFT = true; f.mouse.state = 2;
    f.entityManager.intersect.mockReturnValue({ objecttype: 6 });
    f.setPick({ x: 60, y: 70 }); frames.render(); vi.advanceTimersByTime(500);
    expect(f.entityManager.getOverEntity()).toBeNull();
    expect(f.sent.at(-1)).toEqual({ kind: 'move2', dest: [60, 70] });
    f.up(); vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(2);
  });
  it('keeps a held gesture through a temporary ground picker miss', () => {
    const f = movementFixture(), frames = renderMovementFrame(f);
    f.down(); f.setPick(null); frames.render(); vi.advanceTimersByTime(1000);
    expect(f.sent).toHaveLength(1);
    f.setPick({ x: 60, y: 70 }); frames.render(); vi.advanceTimersByTime(500);
    expect(f.sent.at(-1)).toEqual({ kind: 'move2', dest: [60, 70] });
    f.up(); vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(2);
  });
  it.each(['freeze', 'skill', 'dead', 'loading'])('keeps the %s gate for a captured click even though passive hover is allowed', action => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down(); f.up(); f.mouse.intersect = false;
    if (action === 'freeze') f.session.FreezeUI = true;
    if (action === 'skill') f.mouse.state = 2;
    if (action === 'dead') f.session.Entity!.action = 2;
    if (action === 'loading') f.map.loading = true;
    vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(1); expect(vi.getTimerCount()).toBe(0);
  });
  it('cancels queued floor input at an actual new native Navigation.navigateTo request', () => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down(); f.up();
    const root = document.createElement('div'), path = vi.fn(() => []);
    document.body.append(root);
    Object.assign(f.context, { Navigation: { getRoot: () => root, _host: root, __loaded: true }, normalizeMapName: (map: string) => map.replace(/\.gat$/i, ''),
      _finalTargetData: null, _mapData: { map: 'prontera' }, _pathFindingWorker: {}, MapPathFinder: { findPathBetweenMaps: path } });
    const navigationDependencies = ['initializePathFindingWorker', 'getCurrentMap'].map(name => extractRuntimeNode(vendor, {
      region: 'src/UI/Components/Navigation/Navigation.js', kind: 'function', name,
    })).join('\n');
    vm.runInContext(navigationDependencies.replaceAll('import.meta.url', '"file:///native.js"') + '\n' + navigationParts.navigate + '\nNavigation.navigateTo({startMap:"prontera",startX:1,startY:1,endMap:"prontera",endX:80,endY:90,showWindow:false});', f.context);
    expect(path).toHaveBeenCalledOnce(); vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(1); expect(vi.getTimerCount()).toBe(0);
  });
  it('retires queued ground movement before native skill handling removes its selection UI and restores Mouse.state', () => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down(); f.up();
    f.mouse.state = 2;
    const skill = f.context.SkillTargetSelection_default as { onMapMouseDown: ReturnType<typeof vi.fn> };
    skill.onMapMouseDown.mockImplementation(() => { f.mouse.state = 0; f.sent.push({ kind: 'skill' }); return true; });
    f.down(); f.up(); vi.advanceTimersByTime(1000);
    expect(f.sent.map(packet => packet.kind)).toEqual(['move2', 'skill']); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['onMouseDown', 'onFocus'])('does not overwrite a newer native entity %s operation with an old queued destination', handler => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down(); f.up();
    const entity = { objecttype: 3, onMouseDown: () => false, onFocus: () => false };
    entity[handler as keyof Pick<typeof entity, 'onMouseDown' | 'onFocus'>] = () => { f.sent.push({ kind: 'entity', dest: [80, 90] }); return true; };
    f.entityManager.intersect.mockReturnValue(entity); f.down(); f.up(); vi.advanceTimersByTime(1000);
    expect(f.sent).toEqual([{ kind: 'move2', dest: [30, 40] }, { kind: 'entity', dest: [80, 90] }]); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['blur', 'hidden', 'map-change', 'logout'])('cancels pending click and repetition on %s', action => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down();
    if (action === 'blur') window.dispatchEvent(new Event('blur'));
    if (action === 'hidden') { f.setHidden(true); document.dispatchEvent(new Event('visibilitychange')); }
    if (action === 'map-change' || action === 'logout') {
      const name = action === 'map-change' ? 'onMapChange' : 'cleanGameUI';
      // Invoke the actual patched entry prologue: the remaining native body owns map/UI teardown.
      const file = ts.createSourceFile('entry.js', parts.functions.get(name)!, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      const fn = file.statements[0] as ts.FunctionDeclaration;
      const cancellation = fn.body!.statements.map((statement, index) => ({ statement, index }))
        .filter(({ statement }) => statement.getText(file).replace(/\s+/g, '') === 'MapControl._lastroMovementInput?.cancel();');
      expect(cancellation).toHaveLength(1);
      vm.runInContext(fn.body!.statements.slice(0, cancellation[0]!.index + 1).map(statement => statement.getText(file)).join('\n'), f.context);
    }
    vi.advanceTimersByTime(1000); expect(f.sent).toHaveLength(1);
  });
  it('cancels at the actual MapRenderer.setMap entry, including before loading early-return', () => {
    const f = movementFixture(); f.down(); f.up(); vi.advanceTimersByTime(50); f.setPick({ x: 60, y: 70 }); f.down(); f.map.loading = true;
    vm.runInContext(parts.setMap, f.context); f.map.setMap('geffen.gat'); f.map.loading = false; vi.advanceTimersByTime(1000);
    expect(f.sent).toHaveLength(1);
  });
});

describe('ordinary player click movement', () => {
  it('lets the native friendly focus branch reach walking instead of silently consuming the click', () => {
    const baseline = friendlyPCFixture(true); baseline.down(); baseline.up();
    expect(baseline.pc.onMouseDown).toHaveReturnedWith(true);
    expect(baseline.pc.onFocus).not.toHaveBeenCalled(); expect(baseline.sent).toHaveLength(0);
    const current = friendlyPCFixture();
    const cursor = (current.context as unknown as { Cursor: { ACTION: { DEFAULT: number; ATTACK: number }; setType: ReturnType<typeof vi.fn> } }).Cursor;
    cursor.setType.mockClear(); current.pc.onMouseOver();
    expect(cursor.setType).toHaveBeenCalledWith(cursor.ACTION.DEFAULT);
    expect(cursor.setType).not.toHaveBeenCalledWith(cursor.ACTION.ATTACK);
    current.pc.canAttackEntity.mockClear();
    current.down(); current.up();
    expect(current.pc.onMouseDown).toHaveReturnedWith(false);
    expect(current.pc.onFocus).toHaveReturnedWith(false);
    expect(current.pc.canAttackEntity).toHaveBeenCalledTimes(2);
    expect(current.sent).toEqual([{ kind: 'move2', dest: [30, 40] }]);
    vi.advanceTimersByTime(1000); expect(current.sent).toHaveLength(1); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['pvp', 'gvg'])('routes an attackable %s player click into the native attack request path', mode => {
    const f = friendlyPCFixture();
    if (mode === 'pvp') f.session.mapState.isPVP = true;
    else f.session.mapState.isGVG = true;
    class DirectionPacket { kind = 'direction2'; }
    class AttackPacket { kind = 'attack2'; action = 0; targetGID = 0; }
    Object.assign((f.context as unknown as { PACKET: { CZ: Record<string, unknown> } }).PACKET.CZ, {
      CHANGE_DIRECTION2: DirectionPacket, REQUEST_ACT2: AttackPacket,
    });
    Object.assign(f.context, { PathFinding_default: { search: (_sx: number, _sy: number, _tx: number, _ty: number, _range: number, out: number[]) => {
      out.push(2, 2); return 1;
    } } });
    f.down(); f.up();
    expect(f.pc.onMouseDown).toHaveReturnedWith(false);
    expect(f.pc.canAttackEntity).toHaveReturnedWith(true);
    expect(f.pc.onFocus).toHaveReturnedWith(true);
    expect(f.sent).toEqual([{ kind: 'direction2' }, { kind: 'attack2' }]);
  });
  it.each(['entity-captcha', 'floor-captcha', 'touch', 'shift', 'ctrl', 'alt', 'noshift', 'attackable', 'unknown-capability', 'missing-map', 'missing-capability'])(
    'keeps the native player consumption for %s interactions', mode => {
    const f = friendlyPCFixture();
    if (mode === 'entity-captcha') f.session.captchaGetIdOnEntityClick = true;
    if (mode === 'floor-captcha') f.session.captchaGetIdOnFloorClick = true;
    if (mode === 'touch') f.session.TouchTargeting = true;
    if (mode === 'shift') f.keys.SHIFT = true;
    if (mode === 'ctrl') f.keys.CTRL = true;
    if (mode === 'alt') f.keys.ALT = true;
    if (mode === 'noshift') (f.context.Controls_default as { noshift: boolean }).noshift = true;
    if (mode === 'attackable') f.pc.canAttackEntity.mockReturnValue(true);
    if (mode === 'unknown-capability') f.pc.canAttackEntity.mockReturnValue(undefined as unknown as boolean);
    if (mode === 'missing-map') (f.session as { mapState?: unknown }).mapState = undefined;
    if (mode === 'missing-capability') (f.pc as { canAttackEntity?: unknown }).canAttackEntity = undefined;
    f.down(); f.up();
    expect(f.pc.onFocus).not.toHaveBeenCalled(); expect(f.sent).toHaveLength(0);
    if (mode === 'entity-captcha') expect(f.captcha).toHaveBeenCalledWith(555);
    else expect(f.captcha).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['entity', 'floor'])('keeps %s-ID captcha collection ahead of PVP attacks', mode => {
    const f = friendlyPCFixture(); f.session.mapState.isPVP = true;
    f.pc.canAttackEntity.mockReturnValue(true);
    if (mode === 'entity') f.session.captchaGetIdOnEntityClick = true;
    else f.session.captchaGetIdOnFloorClick = true;
    f.down(); f.up();
    expect(f.pc.onMouseDown).toHaveReturnedWith(true);
    expect(f.pc.onFocus).not.toHaveBeenCalled();
    expect(f.sent).toHaveLength(0);
    if (mode === 'entity') expect(f.captcha).toHaveBeenCalledWith(555);
    else expect(f.captcha).not.toHaveBeenCalled();
  });
  it.each(['skill', 'frozen'])('does not bypass %s protection when the entity method is invoked directly', mode => {
    const f = friendlyPCFixture();
    if (mode === 'skill') f.mouse.state = f.mouse.MOUSE_STATE.USESKILL;
    else f.session.FreezeUI = true;
    expect(f.pc.onMouseDown()).toBe(true); expect(f.pc.onFocus).not.toHaveBeenCalled();
    expect(f.sent).toHaveLength(0);
  });
  it('keeps skill-target selection ahead of the player handler even when the selector declines the click', () => {
    const f = friendlyPCFixture(); f.mouse.state = f.mouse.MOUSE_STATE.USESKILL;
    (f.context.SkillTargetSelection_default as { onMapMouseDown: ReturnType<typeof vi.fn> }).onMapMouseDown.mockReturnValue(false);
    f.down(); f.up();
    expect(f.pc.onMouseDown).toHaveReturnedWith(true); expect(f.pc.onFocus).not.toHaveBeenCalled();
    expect(f.sent).toHaveLength(0);
  });
  it('retains the actual right-click player menu and its trade and equipment callbacks', () => {
    const f = friendlyPCFixture(), menu: { title: string; callback: () => void }[] = [];
    const exchange = vi.fn(), equipment = vi.fn();
    Object.assign(f.context, {
      ContextMenu_default: { remove: vi.fn(), append: vi.fn(), nextGroup: vi.fn(),
        addElement: (title: string, callback: () => void) => menu.push({ title, callback }) },
      DB: { getMessage: (id: number) => `${id} %s` },
      Trade_default: { reqExchange: exchange }, EquipmentController: { onCheckPlayerEquipment: equipment },
      controller: { onOpenChat1to1: vi.fn() }, FriendEngine: { isFriend: () => true },
    });
    vm.runInContext('onMouseDown.call(MapControl,{which:3});onMouseUp.call(MapControl,{which:3});', f.context);
    expect(f.pc.onContextMenu).toHaveBeenCalledOnce(); expect(menu).toHaveLength(3);
    menu.find(item => item.title.startsWith('87 '))!.callback();
    menu.find(item => item.title.startsWith('1360 '))!.callback();
    expect(exchange).toHaveBeenCalledWith(555, 'friend'); expect(equipment).toHaveBeenCalledWith(555);
    expect(f.sent).toHaveLength(0); expect(f.pc.onMouseDown).not.toHaveBeenCalled();
  });
});

describe('ground-picker safety', () => {
  it('does not reuse the previous cell when a fresh native raycast misses', () => {
    const canvas = document.createElement('canvas'); document.body.append(canvas);
    const mouse = { screen: { x: 0, y: 0 }, world: { x: 10, y: 20, z: 0 }, intersect: true, state: 0, MOUSE_STATE: { USESKILL: 2 } };
    const event = new MouseEvent('mousedown', { button: 0 }); Object.defineProperty(event, 'target', { value: canvas });
    expect(refreshLastroGroundInput(event, { mouse, canvas, ready: true, pick: () => false, getHeight: () => 0 })).toBe(false);
    expect(mouse.world).toEqual({ x: -1, y: -1, z: -1 });
  });
});
