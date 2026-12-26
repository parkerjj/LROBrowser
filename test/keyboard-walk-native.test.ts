// @vitest-environment jsdom
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractVendorRegion } from './helpers/vendor-runtime';
// @ts-expect-error The bundled assistant is JavaScript without type declarations.
import { createKeyboardWalk } from '../src/assistant/lro-keyboard-walk.mjs';

interface NativeCamera {
  target: { position: number[] }; angle: Float32Array; angleFinal: Float32Array; modelView: Float32Array; lastTick: number; update(tick: number): void;
}
function nativeCamera(target: { position: number[] }, angle: number): NativeCamera {
  const context = vm.createContext({ console, Float32Array, Math });
  vm.runInContext('function __esmMin(fn) { return () => fn(); }\n'
    + 'const Camera_default = { zoom: 125, smooth: false }, DB = {}, Configs = {}, KEYS = {}, Mouse = {}, SessionStorage_default = {}, Events = {}, __vitePreload = () => {};\n'
    + ['init_KeyEventHandler', 'init_MouseEventHandler', 'init_Events', 'init_Camera$1', 'init_SessionStorage', 'init_Configs', 'init_DBManager', 'init_preload_helper']
      .map(name => `function ${name}() {}`).join('\n') + '\n'
    + ['src/Vendors/gl-matrix.js', 'src/Utils/gl-matrix.js', 'src/Renderer/Camera.js'].map(path => extractVendorRegion(path)).join('\n').replaceAll('import.meta.url', '""')
    + '\ninit_Camera(); globalThis.camera = Camera;', context);
  const camera = context.camera as NativeCamera;
  camera.target = target; camera.angle[0] = camera.angleFinal[0] = 230; camera.angle[1] = camera.angleFinal[1] = angle;
  camera.lastTick = 0; camera.update(16);
  return camera;
}
/** 世界格子在镜头里的位置：x 向右，y 向上。 */
function onScreen(camera: NativeCamera, [x, y]: [number, number]): [number, number] {
  const m = camera.modelView, at = (row: number) => m[row]! * x + m[8 + row]! * y + m[12 + row]!;
  return [at(0), at(1)];
}

afterEach(() => { vi.useRealTimers(); });

describe('WASD against the native camera', () => {
  it.each([0, 45, 90, -30, -135, 200])('follows the screen directions with the camera turned %s degrees', angle => {
    const entity = { position: [100, 100, 0], walk: { speed: 60, path: [], index: 0, total: 0 } }, camera = nativeCamera(entity, angle);
    for (const [code, right, up] of [['KeyW', 0, 1], ['KeyS', 0, -1], ['KeyA', -1, 0], ['KeyD', 1, 0]] as const) {
      vi.useFakeTimers();
      const moves: [number, number][] = [];
      let claim: (event: KeyboardEvent) => boolean = () => false;
      const modules: Record<string, unknown> = {
        'Engine/SessionStorage': { Playing: true, Entity: entity }, 'Renderer/Camera': camera,
        'Renderer/Map/Altitude': { width: 300, height: 300, TYPE: { WALKABLE: 1 }, getCellType: () => 1 },
        'Controls/MapControl': { lroWalkTo: (x: number, y: number) => { moves.push([x, y]); return true; } },
      };
      const walk = createKeyboardWalk({ page: window, assistant: { gameplayVisible: true, getAmdModule: (name: string) => modules[name] ?? null },
        claimKeys: (value: typeof claim) => { claim = value; } });
      walk.setEnabled(true);
      expect(claim(new KeyboardEvent('keydown', { code }))).toBe(true);
      vi.advanceTimersByTime(200); walk.setEnabled(false);
      const from = onScreen(camera, [100, 100]), to = onScreen(camera, moves[0]!), dx = to[0] - from[0], dy = (to[1] - from[1]) / Math.sin(50 * Math.PI / 180);
      const length = Math.hypot(dx, dy);
      expect(length).toBeGreaterThan(10);
      expect(dx / length).toBeCloseTo(right, 1); expect(dy / length).toBeCloseTo(up, 1);
      vi.useRealTimers();
    }
  });
});
