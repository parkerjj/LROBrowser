import { componentVisible } from './lro-assistant-ui.mjs';

// WASD 行走：玩家按住才走，方向以屏幕为准。只算出目标格，检查、间隔和移动封包都用点地面的那一套（MapControl.lroWalkTo）。
const KEYS = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
const TICK = 50, SEND_GAP = 200; // 原生点地面的最短发送间隔
const REFRESH = 500, LOOKAHEAD = 900; // 同方向每 500ms 续一次路，路线多留 400ms，等应答时不停顿
const REPLY = 600; // 松开时服务器还没应答，最多等这么久再刹车
const TAP = 85; // 85ms 内松开算轻点，只走一格
const BRAKE_LEAD = 100; // 刹车落点至少在 100ms 之后，避免请求送到时已经走过而往回退
const DIALOGS = ['NpcBox/NpcBox', 'NpcMenu/NpcMenu', 'NpcStore/NpcStore', 'InputBox/InputBox'];

export function createKeyboardWalk({ page, assistant, claimKeys }) {
  const held = new Set();
  let enabled = false, timer = 0, pressedAt = 0, sentAt = -Infinity, route = null, tap = null;
  const amd = name => assistant.getAmdModule(name);
  const player = () => amd('Engine/SessionStorage')?.Entity;

  function blocked() {
    const doc = page.document, session = amd('Engine/SessionStorage');
    let focus = doc.activeElement;
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
    // 与原生判断能否操作地图的条件相同；不看小地图，它可以被玩家隐藏。
    return !session?.Playing || session.FreezeUI === true || amd('Renderer/MapRenderer')?.loading === true || !player()?.position
      || focus?.isContentEditable || Boolean(focus?.matches?.('input,select,textarea,[contenteditable]:not([contenteditable="false"])'))
      || amd('UI/Components/ShortCutOption/ShortCutOption')?.isCapturing === true
      || DIALOGS.some(name => componentVisible(amd(`UI/Components/${name}`), page));
  }

  /** 按住的键合成的世界方向，最长的轴为 1；左右或上下同时按住时抵消，返回 null。 */
  function direction() {
    let x = 0, y = 0;
    for (const code of held) { x += KEYS[code][0]; y += KEYS[code][1]; }
    if (!x && !y) return null;
    const angle = (Number(amd('Renderer/Camera')?.angle?.[1]) || 0) * Math.PI / 180;
    const dx = x * Math.cos(angle) - y * Math.sin(angle), dy = x * Math.sin(angle) + y * Math.cos(angle);
    const scale = Math.max(Math.abs(dx), Math.abs(dy));
    return [dx / scale, dy / scale];
  }

  /** 沿方向最多走 steps 格，遇到障碍或不能斜穿的墙角就停在前一格。 */
  function reach([dx, dy], steps) {
    const ground = amd('Renderer/Map/Altitude'), [sx, sy] = [...player().position].map(Math.round);
    const free = (x, y) => x >= 0 && y >= 0 && x < ground.width && y < ground.height && Boolean(ground.getCellType(x, y) & ground.TYPE.WALKABLE);
    let x = sx, y = sy;
    for (let step = 1; step <= steps; step++) {
      const nx = Math.round(sx + dx * step), ny = Math.round(sy + dy * step);
      if (!free(nx, ny) || nx !== x && ny !== y && !(free(nx, y) && free(x, ny))) break;
      x = nx; y = ny;
    }
    return x === sx && y === sy ? null : [x, y];
  }

  function walkTo(target) {
    sentAt = page.performance.now();
    return amd('Controls/MapControl')?.lroWalkTo?.(target[0], target[1]) === true;
  }

  /** 松开后把终点改到前方最近、还来得及停下的一格。 */
  function brake() {
    const { walk, position } = player();
    route = null;
    if (!walk?.path || !(walk.index < walk.total)) return;
    const [cx, cy] = [...position].map(Math.round);
    let index = walk.index, [x, y] = position, time = 0;
    for (;;) {
      time += Math.hypot(walk.path[index] - x, walk.path[index + 1] - y) * (Number(walk.speed) || 150);
      if (index + 2 >= walk.total) return; // 快到终点了，不用再发
      // 客户端已经算作站在那一格时，原生不会再发移动请求，要再往前一格。
      if (time >= BRAKE_LEAD && (walk.path[index] !== cx || walk.path[index + 1] !== cy)) break;
      x = walk.path[index]; y = walk.path[index + 1]; index += 2;
    }
    walkTo([walk.path[index], walk.path[index + 1]]);
  }

  function halt() {
    held.clear(); route = tap = null;
    page.clearInterval(timer); timer = 0;
  }

  function tick() {
    if (blocked()) { halt(); return; }
    const now = page.performance.now();
    if (now - sentAt < SEND_GAP) return;
    const { walk } = player(), walking = walk?.index < walk?.total;
    if (!held.size) {
      if (route && !walking && now - sentAt < REPLY) return;
      const target = tap && reach(tap, 1);
      if (target) walkTo(target);
      else if (route) brake();
      halt(); return;
    }
    if (!route && now - pressedAt < TAP) return;
    tap = null;
    const heading = direction();
    if (!heading) { if (route) brake(); return; }
    const same = route && Math.hypot(route.heading[0] - heading[0], route.heading[1] - heading[1]) < 0.08;
    if (same && now - sentAt < REFRESH) return;
    const speed = Math.max(40, Number(walk?.speed) || 150);
    const target = reach(heading, Math.min(14, Math.max(3, Math.ceil(LOOKAHEAD / speed))));
    if (!target) { if (route && !same) brake(); return; }
    if (same && route.target[0] === target[0] && route.target[1] === target[1] && walking) return;
    route = walkTo(target) ? { heading, target } : null;
  }

  /** 返回 true 表示这个按键归行走使用，原生热键不再处理。 */
  function claim(event) {
    // macOS 按住 Cmd 时收不到其他键的松开事件，所以按下 Cmd 就当作全部松开。
    if (event.type === 'keydown' && event.metaKey) { held.clear(); tap = null; }
    if (!enabled || !Object.hasOwn(KEYS, event.code)) return false;
    if (event.type !== 'keydown') {
      const ours = held.has(event.code);
      if (event.type === 'keyup') held.delete(event.code);
      return ours;
    }
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing || event.keyCode === 229 || blocked()) return false;
    // 换图或点地面之后仍按着的键只吞掉，不重新起步。
    if (event.repeat || held.has(event.code)) return true;
    if (!held.size && !route) pressedAt = page.performance.now();
    held.add(event.code);
    if (!route) tap = direction();
    timer ||= page.setInterval(tick, TICK);
    return true;
  }

  page.addEventListener('blur', () => { held.clear(); tap = null; });
  // 点地面后由鼠标接管移动。
  page.document.addEventListener('mousedown', event => { if (event.button === 0 && event.target?.tagName === 'CANVAS') halt(); }, true);
  claimKeys(claim);
  return { setEnabled(value) { enabled = Boolean(value); if (!enabled) halt(); } };
}
