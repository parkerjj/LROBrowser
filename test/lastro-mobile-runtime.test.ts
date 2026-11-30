// @vitest-environment jsdom
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractRuntimeNode, extractVendorRegion, readVendorSource } from './helpers/vendor-runtime';

const vendor = readVendorSource();
const mobile = extractVendorRegion('src/Core/Mobile.js', vendor);
const controls = ['html?raw', 'css?raw', 'js'].map(extension =>
  extractVendorRegion(`src/UI/Components/MobileUI/MobileUI.${extension}`, vendor)).join('\n');
const mapControl = extractVendorRegion('src/Controls/MapControl.js', vendor);
const picker = extractRuntimeNode(vendor, { kind: 'assignment', name: 'refreshLastroGroundInput' });
const skillPicker = extractRuntimeNode(vendor, { kind: 'function', name: 'intersectEntities' });
const cleanups: Array<() => void> = [];

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function initRegion(context: vm.Context, source: string, run: string) {
  for (const match of source.matchAll(/\b(init_[\w$]+)\(\);/g)) context[match[1]!] ??= () => {};
  vm.runInContext(`${source}\n${run}`, context);
}

function fixture(touchscreen = true) {
  const browser = new JSDOM().window;
  const { document, Event, MouseEvent } = browser;
  const canvas = document.createElement('canvas'), panel = document.createElement('div');
  document.body.append(canvas, panel);
  const mouse = { screen: { x: 0, y: 0, width: 392, height: 872 }, world: { x: -1, y: -1, z: -1 },
    intersect: false, state: 0, MOUSE_STATE: { USESKILL: 2 } };
  const pick = vi.fn((_view: unknown, _projection: unknown, point: Int16Array) => { point.set([27, 41]); return true; });
  const walk = vi.fn(() => ({ ...mouse.world })), stop = vi.fn();
  const useSkill = vi.fn(() => ({ ...mouse.world }));
  const session = { Playing: true, isTouchDevice: false, FreezeUI: false, Entity: {}, TouchTargeting: false };
  const camera = { modelView: [], projection: [], action: { active: false }, rotate: vi.fn(), drag: vi.fn(),
    zoomFinal: 100, altitudeTo: 100, altitudeFrom: 0, MAX_ZOOM: 2 };
  function listen(target: EventTarget, type: string, handler: EventListener, options?: AddEventListenerOptions | boolean) {
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  }
  const host = document.createElement('div');
  const context = vm.createContext({
    __esmMin: (init: () => void) => init,
    window: { addEventListener: listen.bind(null, browser), matchMedia: () => ({ matches: touchscreen }), innerWidth: 392, innerHeight: 872 },
    document: { addEventListener: listen.bind(null, document), removeEventListener: document.removeEventListener.bind(document),
      get hidden() { return false; } },
    screen: { availWidth: 392, availHeight: 872 }, navigator: { maxTouchPoints: touchscreen ? 5 : 0 },
    Events: { setTimeout, clearTimeout }, setTimeout, clearTimeout, setInterval, clearInterval,
    MouseEvent, Mouse: mouse, Camera: camera,
    SessionStorage_default: session, KEYS: { SHIFT: false, ALT: false, CTRL: false }, Renderer: { canvas },
    MapRenderer: { currentMap: 'prontera.gat', loading: false }, lastroVendingShoppingActive: () => false,
    lastroMovementUnavailable: () => true,
    Altitude: { width: 100, height: 100, intersect: pick, getCellHeight: () => 2 },
    EntityManager: { getFocusEntity: () => null, getOverEntity: () => null, intersect: () => null, setOverEntity() {} },
    _flag: 2, _skill: { SKID: 1, level: 1 },
    SkillTargetSelection: { TYPE: { PLACE: 2 }, remove() { mouse.state = 0; }, onUseSkillToPos: useSkill },
    SkillTargetSelection_default: {},
    MobileUI_default: { show() {} }, walk, stop,
    GUIComponent: function () { return { _host: host, getRoot: () => host }; },
    UIManager: { addComponent: (component: unknown) => component },
    Preferences: { get: (_name: string, defaults: object) => defaults },
    exports$3: { vec2: { create: () => [] }, mat2: { create: () => [] } },
  });
  initRegion(context, mobile + '\nconst ' + picker + ';\n' + skillPicker + '\n' + mapControl,
    'SkillTargetSelection_default.onMapMouseDown = event => !intersectEntities(event);\n' +
    'init_MapControl(); MapControl.onRequestWalk = walk; MapControl.onRequestStopWalk = stop; MapControl.init();');
  cleanups.push(() => browser.close());
  const point = (identifier: number, x: number, y: number, target = canvas as Element) =>
    ({ identifier, pageX: x, pageY: y, clientX: x, clientY: y, target });
  type Point = ReturnType<typeof point>;
  function touch(type: string, touches: Point[], changedTouches = touches, target: Element = canvas) {
    const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: changedTouches } });
    target.dispatchEvent(event);
    return event;
  }
  function mountControls() {
    document.body.append(host);
    initRegion(context, controls, 'init_MobileUI(); MobileUI._host.innerHTML = MobileUI.render(); MobileUI.init(); MobileUI.onAppend();');
    return host;
  }
  return { canvas, panel, session, mouse, camera, walk, stop, useSkill, pick, point, touch, mountControls };
}

describe('touchscreen map controls', () => {
  it('runs a ground tap through the native picker with the touch coordinates and releases it', () => {
    const f = fixture(), touch = f.point(1, 140, 210);
    f.touch('touchstart', [touch]);
    f.touch('touchend', [], [touch]);
    vi.advanceTimersByTime(250);
    expect(f.pick).toHaveBeenCalledOnce();
    expect(f.walk).toHaveReturnedWith({ x: 27, y: 41, z: 2 });
    expect(f.mouse.screen).toMatchObject({ x: 140, y: 210 });
    expect(f.stop).toHaveBeenCalledOnce();
  });

  it('leaves UI touches to the UI and discards a cancelled map tap', () => {
    const f = fixture(), panelTouch = f.point(1, 20, 15, f.panel), mapTouch = f.point(2, 140, 210);
    expect(f.touch('touchstart', [panelTouch], [panelTouch], f.panel).defaultPrevented).toBe(false);
    f.touch('touchend', [], [panelTouch], f.panel);
    f.touch('touchstart', [mapTouch]);
    f.touch('touchcancel', [], [mapTouch]);
    vi.advanceTimersByTime(250);
    expect(f.walk).not.toHaveBeenCalled();
  });

  it('picks the final touch position before consuming a ground-targeted skill', () => {
    const f = fixture(), start = f.point(1, 140, 210), end = f.point(1, 160, 240);
    f.mouse.state = f.mouse.MOUSE_STATE.USESKILL;
    f.mouse.world = { x: 9, y: 10, z: 1 };
    f.touch('touchstart', [start]);
    f.touch('touchend', [], [end]);
    expect(f.pick).toHaveBeenCalledOnce();
    expect(f.useSkill).toHaveReturnedWith({ x: 27, y: 41, z: 2 });
    expect(f.mouse.screen).toMatchObject({ x: 160, y: 240 });
    expect(f.walk).not.toHaveBeenCalled();
  });

  it('releases a held map tap when a second finger starts a gesture', () => {
    const f = fixture(), first = f.point(1, 70, 200), second = f.point(2, 190, 200);
    f.touch('touchstart', [first]);
    vi.advanceTimersByTime(210);
    expect(f.walk).toHaveBeenCalledOnce();
    f.touch('touchstart', [first, second], [second]);
    f.touch('touchend', [second], [first]);
    f.touch('touchend', [], [second]);
    vi.advanceTimersByTime(300);
    expect(f.walk).toHaveBeenCalledOnce();
    expect(f.stop).toHaveBeenCalledOnce();
  });

  it.each([false, true])('drags the camera when two fingers move unevenly (tilt %s)', tilt => {
    const f = fixture(), first = f.point(1, 70, 200), second = f.point(2, 190, 200);
    f.touch('touchstart', [first]);
    f.touch('touchstart', [first, second], [second]);
    const drift = (id: number, x: number, distance: number) => f.point(id, x + (tilt ? 0 : distance), 200 + (tilt ? distance : 0));
    f.touch('touchmove', [drift(1, 70, 8), second]);
    f.touch('touchmove', [drift(1, 70, 20), drift(2, 190, 12)]);
    expect(f.camera.drag).toHaveBeenCalledWith(tilt ? 0 : 16, tilt ? 16 : 0, tilt);
    expect(f.camera.zoomFinal).toBe(100);
    f.touch('touchend', [second], [first]);
    f.touch('touchend', [], [second]);
    vi.advanceTimersByTime(300);
    expect(f.walk).not.toHaveBeenCalled();
  });

  it('applies pinch distance changes once without rotating the camera', () => {
    const f = fixture(), initial = [f.point(1, 70, 200), f.point(2, 190, 200)];
    const spread = [f.point(1, 50, 200), f.point(2, 210, 200)];
    f.touch('touchstart', initial);
    f.touch('touchmove', spread);
    expect(f.camera.zoomFinal).toBe(96);
    f.touch('touchmove', spread);
    expect(f.camera.zoomFinal).toBe(96);
    f.touch('touchmove', initial);
    expect(f.camera.zoomFinal).toBe(100);
    expect(f.camera.drag).not.toHaveBeenCalled();
  });

  it('recognizes a parallel drag even when the first contact reports 40 px before the second moves', () => {
    const f = fixture(), first = f.point(1, 70, 200), second = f.point(2, 190, 200);
    f.touch('touchstart', [first, second]);
    f.touch('touchmove', [f.point(1, 110, 200), second]);
    f.touch('touchmove', [f.point(1, 110, 200), f.point(2, 230, 200)]);
    expect(f.camera.drag).toHaveBeenCalledWith(40, 0, false);
    expect(f.camera.zoomFinal).toBe(100);
  });

  it('keeps pinch zoom when one finger stays anchored', () => {
    const f = fixture(), first = f.point(1, 70, 200), second = f.point(2, 190, 200);
    f.touch('touchstart', [first, second]);
    f.touch('touchmove', [f.point(1, 30, 200), second]);
    f.touch('touchend', [], [first, second]);
    expect(f.camera.zoomFinal).toBe(96);
    expect(f.camera.drag).not.toHaveBeenCalled();
  });

  it('shows the virtual joystick on a touchscreen and lets the player hide it', () => {
    const f = fixture(), controls = f.mountControls();
    expect(controls.style.display).toBe('block');
    expect(controls.querySelector('#joystickContainer')!.classList.contains('disabled')).toBe(false);
    controls.querySelector<HTMLButtonElement>('#toggleUIButton')!.click();
    expect(controls.querySelector('#joystickContainer')!.classList.contains('disabled')).toBe(true);
  });

  it('does not show touchscreen controls on a mouse-first device', () => {
    expect(fixture(false).mountControls().style.display).toBe('none');
  });

  it('measures the visible joystick at touch start and resets it when the touch is cancelled', () => {
    const f = fixture(), controls = f.mountControls();
    const base = controls.querySelector('#joystickBase')!;
    const thumb = controls.querySelector<HTMLElement>('#joystickThumb')!;
    vi.spyOn(base, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 100, 100));
    const center = f.point(1, 60, 60, thumb), offset = f.point(1, 90, 60, thumb);
    f.touch('touchstart', [center], [center], thumb);
    f.touch('touchmove', [offset], [offset], thumb);
    expect(thumb.style.transform).toBe('translate(30px, 0px)');
    f.touch('touchcancel', [], [offset], thumb);
    expect(thumb.style.transform).toBe('translate(0, 0)');
  });

  it('moves and releases the joystick only with the finger that started it', () => {
    const f = fixture(), controls = f.mountControls();
    const base = controls.querySelector('#joystickBase')!;
    const thumb = controls.querySelector<HTMLElement>('#joystickThumb')!;
    vi.spyOn(base, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 100, 100));
    const mapFinger = f.point(1, 290, 430);
    const thumbFinger = f.point(2, 60, 60, thumb), moved = f.point(2, 85, 60, thumb);
    f.touch('touchstart', [mapFinger]);
    f.touch('touchstart', [mapFinger, thumbFinger], [thumbFinger], thumb);
    expect(thumb.style.transform).toBe('translate(0px, 0px)');
    f.touch('touchend', [thumbFinger], [mapFinger]);
    f.touch('touchmove', [moved], [moved], thumb);
    expect(thumb.style.transform).toBe('translate(25px, 0px)');
    f.touch('touchend', [], [moved], thumb);
    expect(thumb.style.transform).toBe('translate(0, 0)');
  });
});

it.each([
  ['startup', 'Background.setImage("bgi_temp.bmp");'],
  ['map', 'Background.setLoading();'],
])('fits the %s loading image inside a portrait viewport at its original aspect ratio', (_phase, load) => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect() {}, fillRect() {}, fillText() {}, measureText: () => ({ width: 12 }),
  } as unknown as CanvasRenderingContext2D);
  const context = vm.createContext({ document, __esmMin: (init: () => void) => init,
    DB: { INTERFACE_PATH: '/interface/' }, Client: { loadFile: (path: string, ready: (url: string) => void) => ready(path) } });
  initRegion(context, extractVendorRegion('src/UI/Background.js', vendor),
    `init_Background(); document.body.append(_container); Background.resize(392, 872); ${load}`);
  const background = context._container as HTMLElement;
  expect(background.style.backgroundSize).toBe('contain');
  expect(background.style.backgroundPosition).toBe('center');
  expect(background.style.backgroundRepeat).toBe('no-repeat');
});
