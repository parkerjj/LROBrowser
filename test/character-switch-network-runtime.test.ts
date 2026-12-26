import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DirectTcpSocket } from '../src/network/direct-tcp-socket';
import type { LegacyClientSocket } from '../src/network/client-socket';
import { NativeSocket, type NativeNetEvent } from '../src/network/native-socket';
import { patchRuntimeCharacterSwitch, patchRuntimeNetworkHandoffCleanup } from '../scripts/lastro-character-switch.mjs';
// @ts-expect-error The reviewed LastRO card protocol helpers have no declaration file.
import * as cardProtocol from '../vendor/v2/lastro-card-collection.mjs';

const vendor = readFileSync(new URL('../vendor/v2/Online.js', import.meta.url), 'utf8');
function region(name: string, source = vendor) {
  const start = source.indexOf(`//#region ${name}`);
  const end = source.indexOf('//#endregion', start);
  if (start < 0 || end < 0) throw new Error(`Missing native region: ${name}`);
  return source.slice(start, end + '//#endregion'.length);
}
const native = [
  'src/Network/NetworkManager.js', 'src/Engine/MapEngine.js',
].map(name => region(name)).join('\n');
const switchPatched = patchRuntimeNetworkHandoffCleanup(patchRuntimeCharacterSwitch(native));
const patched = switchPatched;
function declarations(source: string, names: string[]) {
  const file = ts.createSourceFile('native.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  return names.map(name => {
    const matches = file.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    if (matches.length !== 1) throw new Error(`Missing native function: ${name}`);
    return matches[0]!.getText(file);
  }).join('\n');
}
function reloadMethod() {
  const file = ts.createSourceFile('CharEngine.js', region('src/Engine/CharEngine.js'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  let method: ts.MethodDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isClassExpression(node) && node.name?.text === 'CharEngine') {
      method = node.members.find(member => ts.isMethodDeclaration(member) && member.name.getText(file) === 'reload') as ts.MethodDeclaration | undefined;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (!method) throw new Error('Missing native CharEngine.reload');
  return method.getText(file);
}
const nativeReload = reloadMethod();
const restartDecoderStart = vendor.indexOf('  PACKET.ZC.RESTART_ACK = function ');
const restartDecoderEnd = vendor.indexOf('  PACKET.ZC.RESTART_ACK.size = 3;', restartDecoderStart);
if (restartDecoderStart < 0 || restartDecoderEnd < 0) throw new Error('Missing native RESTART_ACK decoder');
const restartDecoder = vendor.slice(restartDecoderStart, restartDecoderEnd);
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function microtasks() {
  for (let index = 0; index < 12; index++) await Promise.resolve();
}
const fixtures: Array<ReturnType<typeof runtime>> = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) fixture.cleanup();
  await microtasks();
});

function runtime(source = patched) {
  const timeline: string[] = [], reported: unknown[] = [], messages: string[] = [];
  const transports: FakeTcpSocket[] = [], sockets: DirectTcpSocket[] = [];
  const receiveTimers: Array<() => void> = [], timerErrors: unknown[] = [];
  const decoded: Array<{ source: string; value: number }> = [];
  const clock = { now: 1_000_000 };
  const sent: unknown[] = [];
  const charInit = vi.fn(() => timeline.push('character.init'));
  const background = vi.fn((callback: () => void) => { timeline.push('background'); callback(); });
  const packetCrypt = { init: vi.fn(), reset: vi.fn(), process: vi.fn() };
  class FakeTcpSocket {
    readonly openGate = deferred<{ readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }>();
    readonly closeGate = deferred<void>();
    readonly opened = this.openGate.promise;
    readonly closed = this.closeGate.promise;
    controller!: ReadableStreamDefaultController<Uint8Array>;
    cancelled = false;
    ended = false;
    readonly readable = new ReadableStream<Uint8Array>({
      start: controller => { this.controller = controller; },
      cancel: () => { this.cancelled = true; },
    });
    readonly writable = new WritableStream<Uint8Array>({
      write: () => { throw new Error('Character-switch fixture must never send a packet'); },
    });
    readonly close = vi.fn(async () => {
      timeline.push('transport.close');
      expect(this.readable.locked).toBe(false);
      expect(this.writable.locked).toBe(false);
    });
    constructor() { transports.push(this); }
    open() { this.openGate.resolve({ readable: this.readable, writable: this.writable }); }
    push(bytes: Uint8Array) { this.controller.enqueue(bytes); }
    eof() { this.ended = true; this.controller.close(); }
  }
  const context = vm.createContext({
    ...cardProtocol,
    ArrayBuffer, Uint8Array, DataView, Int8Array, Int32Array, Float32Array, Math, Number,
    Date: { now: () => clock.now },
    window: {}, SEEK_SET: 2, SEEK_CUR: 1,
    console: {
      log: vi.fn(), error: vi.fn(), info: vi.fn(),
      warn: vi.fn(() => timeline.push('network.disconnect')),
    },
    __esmMin: (initialize: () => void) => initialize,
    init_Struct() {}, init_CodepageManager() {},
    CodepageManager: { decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes) },
    Configs: { get: (_name: string, fallback: unknown) => fallback },
    isObserverMode: () => false,
    runObserverPacketHandler: (callback: () => void) => { callback(); return true; },
    parseLastROFrameHeader: () => null,
    PacketVerManager_default: { value: 20211103 },
    PacketCrypt_default: packetCrypt,
    PacketLength_default: { getPacketLength: (id: number) => id === 0x00b3 ? 3 : 4 },
    PACKET: { ZC: {}, CZ: { RESTART: class { type = 0; } } }, Packets: { list: {} }, packetDump: false,
    _socket: null, _sockets: [], _receiveStates: new WeakMap(), _onDisconnect: undefined, _zoneCloseExpectedUntil: 0,
    _save_buffer: null, _receive_yield_pending: false,
    setTimeout: (callback: () => void) => receiveTimers.push(callback),
    setInterval: () => 1, clearInterval: vi.fn(),
    GuildEngine: { guild_id: 7 }, SessionStorage_default: { Achievement: {} }, Mouse: { intersect: true },
    cleanGameUI: vi.fn(() => timeline.push('game.cleanup')),
    MapRenderer: { free: vi.fn(() => timeline.push('map.free')) },
    Renderer: { stop: vi.fn(() => timeline.push('renderer.stop')) },
    ChatBox_default: { addText: vi.fn(), TYPE: { ERROR: 1 }, FILTER: { PUBLIC_LOG: 2 } },
    DB: { getMessage: () => 'Return to character selection refused' },
    init_CharEngine: () => timeline.push('character.module'), init_UIManager() {},
    UIManager_exports: { default: { showErrorBox: (message: string) => messages.push(message) } },
    UIManager: { removeComponents: vi.fn() }, Background: { setLoginBackground: background },
    _server$1: { name: 'fixture' }, fixtureCharacterInit: charInit, fixtureSent: sent,
    __vitePreload: (loader: () => Promise<unknown>) => loader(),
    _socketFactory: () => {
      const socket = new DirectTcpSocket('fixture.invalid', 1, {
        TCPSocket: FakeTcpSocket, now: () => 0, reportError: error => reported.push(error),
      });
      sockets.push(socket);
      return socket;
    },
  });
  vm.runInContext(region('src/Utils/BinaryReader.js'), context);
  context.init_BinaryReader();
  vm.runInContext([
    declarations(region('src/Renderer/Entity/EntityWalk.js'), ['lastroCancelMovement', 'lastroMovementUnavailable']),
    declarations(region('src/Network/NetworkManager.js', source), [
      'connect', 'createReceiveState', 'getReceiveState', 'clearReceiveState',
      'receive', 'read$1', 'onClose$9', 'close', 'setPing', 'expectZoneClose', 'cancelExpectedZoneClose',
      'sendPacket', 'send',
    ]),
    declarations(region('src/Engine/MapEngine.js', source), ['onRestartAnswer', 'onRestart', 'onRestartRequest', 'onReassemblyAuth']),
    declarations(region('src/Engine/CharEngine.js'), ['onConnectRequest', 'onCharListNotify']),
    `class CharEngine { static init() { fixtureCharacterInit(); } ${nativeReload} }
      var CharEngine_exports = { default: CharEngine };
      var Network = { connect, close, read: read$1, expectZoneClose, cancelExpectedZoneClose,
        sendPacket: pkt => fixtureSent.push(pkt) };`,
    restartDecoder,
  ].join('\n').replaceAll('import.meta.url', '"file:///native.js"'), context);
  vm.runInContext(`Packets.list[0x00b3] = { Struct: PACKET.ZC.RESTART_ACK, callback: onRestartAnswer };`, context);
  for (const [id, sourceName] of [[0x7ffe, 'character'], [0x7fff, 'map']] as const) {
    context.Packets.list[id] = {
      Struct: class FixturePacket { value: number; constructor(reader: { readUShort(): number }) { this.value = reader.readUShort(); } },
      callback: (packet: { value: number }) => decoded.push({ source: sourceName, value: packet.value }),
    };
  }
  async function connect(isZone = true) {
    const complete = vi.fn();
    context.connect('fixture.invalid', 1, complete, isZone);
    await microtasks();
    const socket = sockets.at(-1)!, transport = transports.at(-1)!;
    transport.open();
    await microtasks();
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    return { socket, transport, state: context.getReceiveState(socket) };
  }
  async function flushReceiveTimers(limit = 30) {
    let count = 0;
    while (receiveTimers.length) {
      if (++count > limit) throw new Error('Receive continuation did not finish within the fixture timer limit');
      const callback = receiveTimers.shift()!;
      try { callback(); } catch (error) { timerErrors.push(error); }
      await microtasks();
    }
    return count;
  }
  return {
    context, timeline, transports, sockets, reported, messages, decoded, charInit, background, packetCrypt, clock, sent,
    receiveTimers, timerErrors, connect, flushReceiveTimers,
    cleanup() { for (const socket of sockets) socket.close(); },
  };
}
function fixture(source = patched) {
  const value = runtime(source);
  fixtures.push(value);
  return value;
}
function dataFrame(id: number, value: number) {
  const bytes = new Uint8Array(4), view = new DataView(bytes.buffer);
  view.setUint16(0, id, true); view.setUint16(2, value, true);
  return bytes;
}
function batchFrames(count: number, tail = new Uint8Array(0)) {
  const bytes = new Uint8Array(count * 4 + tail.length);
  for (let index = 0; index < count; index++) bytes.set(dataFrame(0x7fff, index), index * 4);
  bytes.set(tail, count * 4);
  return bytes;
}
const accepted = new Uint8Array([0xb3, 0, 1]);
const refused = new Uint8Array([0xb3, 0, 0]);

describe('resumable character transport', () => {
  it('keeps selection available during recovery and services replayed character-list notifications', () => {
    const h = fixture();
    const send = vi.fn(() => true);
    const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send };
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), false);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'connected', protocol: 'resume' });
    socket.onState?.({ phase: 'reconnecting', protocol: 'resume' });

    const buffer = new ArrayBuffer(3);
    class CharPacket {
      build() { return { buffer, view: new DataView(buffer) }; }
    }
    h.context.PACKET.CH = { SELECT_CHAR: CharPacket, CHARLIST_REQ: CharPacket };
    h.context.Network.sendPacket = h.context.sendPacket;
    const remove = vi.fn(), append = vi.fn();
    h.context.Controller$2 = { getUI: () => ({ remove }) };
    h.context.UIManager.getComponent = () => ({ append });
    h.context.SoundManager = { play: vi.fn() };
    h.context.Player = class Player {
      constructor(readonly entity: { CharNum: number }) {}
    };
    const character = { CharNum: 1 };
    h.context.onConnectRequest(character);
    expect(send).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    expect(h.context.SessionStorage_default.Entity).toBeUndefined();

    h.context.onCharListNotify({ TotalCnt: 2 });
    expect(send.mock.calls).toEqual([[buffer, true], [buffer, true]]);
    socket.onState?.({ phase: 'connected', protocol: 'resume', recoveryCount: 1 });
    h.context.onConnectRequest(character);
    expect(send).toHaveBeenCalledTimes(3);
    expect(remove).toHaveBeenCalledOnce();
    expect(append).toHaveBeenCalledOnce();
    expect(h.context.SessionStorage_default.Entity).toMatchObject({ entity: character });
  });
});

describe('resumable map transport at the game packet boundary', () => {
  it('acknowledges the accepted reply natively and starts character login without waiting for the shutdown', async () => {
    const h = fixture();
    let emit!: (event: NativeNetEvent) => void;
    const invoke = vi.fn((command: string): Promise<unknown> => command === 'net_open' ? Promise.resolve(12) : new Promise(() => {}));
    const socket = new NativeSocket({ kind: 'relay', host: 'wss://port.lastro.cn/45.248.10.247:26569', port: 0 }, {
      invoke,
      createChannel(receive) { emit = receive; return 'test-channel'; },
      reportError: error => h.reported.push(error),
    });
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), true);
    await microtasks();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    h.context.onRestartRequest();
    emit({ type: 'data', bytes: accepted.slice().buffer });
    await microtasks();

    expect(invoke).toHaveBeenLastCalledWith('net_close', { id: 12, received: 1 });
    expect(h.context._socket).toBeNull();
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.messages).toEqual([]);
    expect(h.reported).toEqual([]);
  });

  it.each(['resume', 'legacy'] as const)('ends the KoreEngine session and keeps map packets off the %s character socket', async protocol => {
    const h = fixture();
    const kore = { beginMapConnection: vi.fn(() => 7), endGameSession: vi.fn() };
    h.context.KoreEngine = kore;
    const open = (isZone: boolean) => {
      const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send: vi.fn(() => true) };
      h.context._socketFactory = () => socket;
      h.context.connect('fixture.invalid', 1, vi.fn(), isZone);
      socket.connected = true;
      socket.onComplete?.(true);
      socket.onState?.({ phase: 'connected', protocol });
      return socket;
    };
    class Packet {
      build() { const buffer = new ArrayBuffer(6); return { buffer, view: new DataView(buffer) }; }
    }
    class Attack extends Packet {}
    class Ping extends Packet {}
    class Enter extends Packet {}
    Object.assign(h.context.PACKET, { CZ: { REQUEST_ACT2: Attack, PING: Ping }, CH: { ENTER: Enter } });

    const map = open(true);
    expect(h.context.sendPacket(new Attack())).not.toBe(false);
    expect(map.send).toHaveBeenCalledOnce();
    map.onMessage?.(accepted.slice().buffer);
    await microtasks();
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(kore.endGameSession).toHaveBeenCalledOnce();

    // A character server drops the client when it receives a map packet.
    const character = open(false);
    expect(h.context.sendPacket(new Attack())).toBe(false);
    expect(character.send).not.toHaveBeenCalled();
    h.context.sendPacket(new Enter());
    h.context.sendPacket(new Ping());
    expect(character.send).toHaveBeenCalledTimes(2);
  });

  it('sends a replayed map challenge reply through the ordered recovery queue', () => {
    const h = fixture();
    const send = vi.fn(() => true);
    const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send };
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), true);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'connected', protocol: 'resume' });
    socket.onState?.({ phase: 'reconnecting', protocol: 'resume' });

    const buffer = new ArrayBuffer(3);
    class Challenge {}
    class Response {
      build() { return { buffer, view: new DataView(buffer) }; }
    }
    h.context.Network.sendPacket = h.context.sendPacket;
    h.context.packetMap = new Map([[Challenge, Response]]);
    h.context.onReassemblyAuth(new Challenge());
    expect(send).toHaveBeenCalledExactlyOnceWith(buffer, true);
    expect(h.packetCrypt.process).toHaveBeenCalledOnce();
  });

  it('restores movement after a long recovery with an outstanding map heartbeat', () => {
    const h = fixture();
    const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send: vi.fn() };
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), true);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'connected', protocol: 'resume' });
    h.context.SessionStorage_default.Playing = true;
    h.context.SessionStorage_default.ping = { returned: false, _lastroUnansweredSince: h.clock.now };

    socket.onState?.({ phase: 'reconnecting', protocol: 'resume' });
    h.clock.now += 60_000;
    expect(h.context.lastroMovementUnavailable()).toBe(true);
    socket.onState?.({ phase: 'connected', protocol: 'resume', recoveryCount: 1 });
    expect(h.context.lastroMovementUnavailable()).toBe(false);
  });

  it.each([
    { paused: true, closeCode: 4001, switches: false },
    { paused: true, closeCode: 1000, switches: false },
    // The relay reports the map server closing its TCP connection as 4001; native errors carry no code.
    { paused: false, closeCode: 4001, switches: true },
    { paused: false, closeCode: 1000, switches: true },
    { paused: false, closeCode: undefined, switches: true },
  ])('treats any map close after an accepted restart request as the switch ($paused, $closeCode)', async ({ paused, closeCode, switches }) => {
    const h = fixture();
    const send = vi.fn(() => true);
    const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send };
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), true);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'connected', protocol: 'resume' });
    if (paused) socket.onState?.({ phase: 'reconnecting', protocol: 'resume' });

    const buffer = new ArrayBuffer(3);
    h.context.PACKET.CZ.RESTART = class {
      type = 0;
      build() { return { buffer, view: new DataView(buffer) }; }
    };
    h.context.Network.sendPacket = h.context.sendPacket;
    h.context.onRestartRequest();
    expect(send).toHaveBeenCalledTimes(paused ? 0 : 1);
    expect(h.packetCrypt.process).toHaveBeenCalledTimes(paused ? 0 : 1);

    socket.onState?.({ phase: 'closed', protocol: 'resume' });
    socket.connected = false;
    socket.onClose?.({ code: closeCode });
    await microtasks();
    expect(h.charInit).toHaveBeenCalledTimes(switches ? 1 : 0);
    expect(h.messages).toEqual(switches ? [] : ['Disconnected from Server.']);
  });

  it.each([
    // 15s of silence before the loss is noticed, plus up to 65s of recovery.
    { protocol: 'resume', closedAfterMs: 80_000, switches: true },
    { protocol: 'resume', closedAfterMs: 100_000, switches: false },
    { protocol: 'legacy', closedAfterMs: 9_000, switches: true },
    { protocol: 'legacy', closedAfterMs: 11_000, switches: false },
  ] as const)('covers the $protocol recovery period while waiting for the restart reply ($closedAfterMs ms)', async ({ protocol, closedAfterMs, switches }) => {
    const h = fixture();
    const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send: vi.fn(() => true) };
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), true);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'connected', protocol });
    h.context.PACKET.CZ.RESTART = class {
      type = 0;
      build() { const buffer = new ArrayBuffer(3); return { buffer, view: new DataView(buffer) }; }
    };
    h.context.Network.sendPacket = h.context.sendPacket;
    h.context.onRestartRequest();

    // The link dies silently and takes the reply with it; the relay later refuses to resume.
    if (protocol === 'resume') socket.onState?.({ phase: 'reconnecting', protocol });
    h.clock.now += closedAfterMs;
    socket.connected = false;
    socket.onClose?.({ code: 4001 });
    await microtasks();
    expect(h.charInit).toHaveBeenCalledTimes(switches ? 1 : 0);
    expect(h.messages).toEqual(switches ? [] : ['Disconnected from Server.']);
  });

  it('gates raw sends and item, NPC and transaction packets before building and encrypting, then drains replay', async () => {
    const h = fixture();
    const kore = { beginMapConnection: vi.fn(() => 7), mirrorMapData: vi.fn(), setRelayNetworkState: vi.fn() };
    h.context.KoreEngine = kore;
    const socket: LegacyClientSocket = { connected: false, close: vi.fn(), send: vi.fn(() => true) };
    h.context._socketFactory = () => socket;
    const complete = vi.fn();
    h.context.connect('fixture.invalid', 1, complete, true);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'connected', protocol: 'resume' });

    const buffer = dataFrame(0x7fff, 2).buffer;
    const build = vi.fn(() => ({ buffer, view: new DataView(buffer) }));
    class UseItem { build = build; }
    class NpcMenu { build = build; }
    class BuyItem { build = build; }
    class SellItem { build = build; }
    class TradeItem { build = build; }
    h.context.sendPacket(new UseItem());
    expect(h.packetCrypt.process).toHaveBeenCalledOnce();
    expect(socket.send).toHaveBeenCalledOnce();

    socket.onState?.({ phase: 'reconnecting', protocol: 'resume' });
    for (const packet of [new UseItem(), new NpcMenu(), new BuyItem(), new SellItem(), new TradeItem()]) {
      expect(h.context.sendPacket(packet)).toBe(false);
    }
    expect(h.context.send(buffer)).toBe(false);
    expect(build).toHaveBeenCalledOnce();
    expect(h.packetCrypt.process).toHaveBeenCalledOnce();
    expect(socket.send).toHaveBeenCalledOnce();

    const replay = batchFrames(40).slice().buffer;
    socket.onMessage?.(replay);
    expect(h.decoded).toHaveLength(32);
    socket.onState?.({ phase: 'connected', protocol: 'resume', recoveryCount: 1 });
    expect(h.context.sendPacket(new UseItem())).toBe(false);
    expect(kore.setRelayNetworkState).toHaveBeenCalledTimes(2);

    await h.flushReceiveTimers();
    expect(h.decoded).toHaveLength(40);
    expect(kore.mirrorMapData).toHaveBeenCalledExactlyOnceWith(7, replay, { aligned: true });
    expect(kore.setRelayNetworkState).toHaveBeenLastCalledWith(7, expect.objectContaining({ phase: 'connected', recoveryCount: 1 }));
    h.context.sendPacket(new UseItem());
    expect(h.packetCrypt.process).toHaveBeenCalledTimes(2);
    expect(socket.send).toHaveBeenCalledTimes(2);
    expect(h.packetCrypt.init).toHaveBeenCalledOnce();
    expect(h.packetCrypt.reset).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.messages).toEqual([]);
    h.context.close();
  });

  it('retires old relay sessions on handoff and cancels a late replacement on exit', () => {
    const h = fixture();
    const first = { connected: false, close: vi.fn(), send: vi.fn() } as LegacyClientSocket;
    const second = { connected: false, close: vi.fn(), send: vi.fn() } as LegacyClientSocket;
    const third = { connected: false, close: vi.fn(), send: vi.fn() } as LegacyClientSocket;
    h.context._socketFactory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second).mockReturnValueOnce(third);

    h.context.connect('fixture.invalid', 1, vi.fn(), false);
    first.connected = true;
    first.onComplete?.(true);
    first.onState?.({ phase: 'connected', protocol: 'resume' });
    h.context.connect('fixture.invalid', 2, vi.fn(), true);
    second.connected = true;
    second.onComplete?.(true);
    second.onState?.({ phase: 'connected', protocol: 'resume' });
    // Like the official client: the old session ends once the new server has accepted us.
    expect(first.close).not.toHaveBeenCalled();
    h.context.setPing(() => {});
    expect(first.close).toHaveBeenCalledOnce();
    expect(h.context._socket).toBe(second);

    const complete = vi.fn();
    h.context.connect('fixture.invalid', 3, complete, true);
    h.context.close();
    third.onComplete?.(true);
    expect(second.close).toHaveBeenCalledOnce();
    expect(third.close).toHaveBeenCalledOnce();
    expect(h.context._socket).toBeNull();
    expect(complete).not.toHaveBeenCalled();
  });

  it('publishes restored state if another delivery drained the saved bytes before the parser timer', async () => {
    const h = fixture();
    const socket = { connected: false, close: vi.fn(), send: vi.fn() } as LegacyClientSocket;
    const report = h.context.LastROReportRelayState = vi.fn();
    h.context._socketFactory = () => socket;
    h.context.connect('fixture.invalid', 1, vi.fn(), true);
    socket.connected = true;
    socket.onComplete?.(true);
    socket.onState?.({ phase: 'reconnecting', protocol: 'resume' });
    socket.onMessage?.(batchFrames(33).slice().buffer);
    socket.onMessage?.(batchFrames(1).slice().buffer);
    const recovered = { phase: 'connected', protocol: 'resume' } as const;
    socket.onState?.(recovered);
    await h.flushReceiveTimers();
    expect(h.decoded).toHaveLength(34);
    expect(report).toHaveBeenLastCalledWith(recovered);
  });
});

describe('character switch with the real native network lifecycle', () => {
  it('reproduces EOF reporting a disconnect before the native asynchronous character reload', async () => {
    const h = fixture(native), old = await h.connect();
    old.transport.push(accepted); old.transport.eof();
    await microtasks();
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.timeline.indexOf('network.disconnect')).toBeLessThan(h.timeline.indexOf('background'));
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(h.reported).toEqual([]);
  });

  it('detaches the accepted map connection before EOF without changing the character reload', async () => {
    const h = fixture(), old = await h.connect();
    old.transport.push(accepted); old.transport.eof();
    await microtasks();
    expect(h.messages).toEqual([]);
    expect(h.context.console.warn).not.toHaveBeenCalled();
    expect(h.timeline.indexOf('transport.close')).toBeLessThan(h.timeline.indexOf('game.cleanup'));
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.background).toHaveBeenCalledOnce();
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(old.state.closed).toBe(true);
    expect(h.context._socket).toBeNull();
    expect(h.context._sockets).toEqual([]);
    expect(h.packetCrypt.reset).toHaveBeenCalledOnce();
    expect(h.reported).toEqual([]);
  });

  it('keeps the map connection open when the server refuses returning to character selection', async () => {
    const h = fixture(), old = await h.connect();
    old.transport.push(refused);
    await microtasks();
    expect(old.socket.connected).toBe(true);
    expect(h.context._socket).toBe(old.socket);
    expect(old.transport.close).not.toHaveBeenCalled();
    expect(h.context.ChatBox_default.addText).toHaveBeenCalledOnce();
    expect(h.charInit).not.toHaveBeenCalled();
    old.transport.eof();
    await microtasks();
    expect(h.messages).toEqual(['Disconnected from Server.']);
  });

  it.each(['map', 'character'] as const)('still reports an unexpected disconnect from the new %s connection', async kind => {
    const h = fixture(), old = await h.connect();
    old.transport.push(accepted); old.transport.eof();
    await microtasks();
    const next = await h.connect(kind === 'map');
    next.transport.eof();
    await microtasks();
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(next.transport.close).toHaveBeenCalledOnce();
    expect(old.transport.close).toHaveBeenCalledOnce();
  });

  it('makes repeated intentional closes harmless after a successful switch', async () => {
    const h = fixture(), old = await h.connect();
    old.transport.push(accepted);
    await microtasks();
    h.context.close(); h.context.close(); old.socket.close();
    old.transport.closeGate.resolve();
    await microtasks();
    expect(h.messages).toEqual([]);
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.packetCrypt.reset).toHaveBeenCalledOnce();
  });

  it('handles repeated switches and late old-socket close events without disconnecting the replacement', async () => {
    const h = fixture();
    let current = await h.connect();
    for (let index = 0; index < 4; index++) {
      const old = current;
      old.transport.push(accepted); old.transport.eof();
      await microtasks();
      current = await h.connect();
      old.transport.closeGate.resolve();
      await microtasks();
      expect(h.context._socket).toBe(current.socket);
      expect(current.socket.connected).toBe(true);
      expect(h.context._sockets).toEqual([current.socket]);
      expect(old.transport.close).toHaveBeenCalledOnce();
      expect(h.messages).toEqual([]);
    }
    expect(h.charInit).toHaveBeenCalledTimes(4);
    expect(h.packetCrypt.reset).toHaveBeenCalledTimes(4);
    expect(h.reported).toEqual([]);
  });

  it('reproduces native ping cleanup removing the new socket after a synchronous old close callback', async () => {
    const h = fixture(native), old = await h.connect(false), next = await h.connect();
    expect(h.context._sockets).toEqual([old.socket, next.socket]);
    h.context.setPing(() => {});
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(next.transport.close).not.toHaveBeenCalled();
    expect(h.context._socket).toBe(next.socket);
    expect(h.context._sockets).toEqual([]);
    expect(h.messages).toEqual([]);
  });

  it.each([1, 3])('closes all %s superseded connections during ping setup while retaining the current map socket', async count => {
    const h = fixture(), old = [];
    for (let index = 0; index < count; index++) old.push(await h.connect(index % 2 === 0));
    const next = await h.connect();
    h.context.setPing(() => {});
    expect(h.context._sockets).toEqual([next.socket]);
    expect(h.context._socket).toBe(next.socket);
    expect(next.transport.close).not.toHaveBeenCalled();
    for (const previous of old) {
      expect(previous.transport.close).toHaveBeenCalledOnce();
      expect(previous.socket.connected).toBe(false);
      expect(previous.state.closed).toBe(true);
      previous.transport.closeGate.resolve();
      h.context.onClose$9.call(previous.socket, new Error('Late old close'));
    }
    await microtasks();
    expect(h.context._sockets).toEqual([next.socket]);
    expect(next.socket.connected).toBe(true);
    expect(h.messages).toEqual([]);
    expect(h.reported).toEqual([]);
  });

  it('retains the current connection when obsolete sockets deliver close callbacks asynchronously', async () => {
    const h = fixture(), old = [await h.connect(false), await h.connect()], next = await h.connect();
    const delayed: Array<() => void> = [];
    for (const previous of old) {
      const close = previous.socket.close.bind(previous.socket);
      previous.socket.close = vi.fn(() => { delayed.push(close); });
    }
    h.context.setPing(() => {});
    expect(h.context._sockets).toEqual([next.socket]);
    expect(delayed).toHaveLength(2);
    for (const previous of old) expect(previous.state.closed).toBe(true);
    for (const callback of delayed) callback();
    await microtasks();
    for (const previous of old) expect(previous.transport.close).toHaveBeenCalledOnce();
    expect(h.context._sockets).toEqual([next.socket]);
    expect(next.socket.connected).toBe(true);
    expect(h.messages).toEqual([]);
  });

  it('isolates partial frames and native one-shot readers between old map, character and replacement map sockets', async () => {
    const h = fixture(), old = await h.connect();
    const oldReader = vi.fn();
    old.transport.push(dataFrame(0x7fff, 11).subarray(0, 3));
    await microtasks();
    expect(new Uint8Array(old.state.saveBuffer)).toEqual(dataFrame(0x7fff, 11).subarray(0, 3));
    h.context.read$1(oldReader);
    h.context.onRestartAnswer({ type: 1 });
    await microtasks();
    expect(old.state.saveBuffer).toBeNull();
    expect(old.state.readCallback).toBeNull();
    const character = await h.connect(false);
    const characterReader = vi.fn((reader: { readULong(): number }) => expect(reader.readULong()).toBe(42));
    h.context.read$1(characterReader);
    character.transport.push(new Uint8Array([42, 0, 0, 0, ...dataFrame(0x7ffe, 22)]));
    await microtasks();
    expect(characterReader).toHaveBeenCalledOnce();
    expect(oldReader).not.toHaveBeenCalled();
    expect(h.decoded).toEqual([{ source: 'character', value: 22 }]);
    const replacement = await h.connect();
    h.context.setPing(() => {});
    expect(character.state.closed).toBe(true);
    const mapReader = vi.fn((reader: { readULong(): number }) => expect(reader.readULong()).toBe(99));
    h.context.read$1(mapReader);
    h.context.receive.call(old.socket, dataFrame(0x7fff, 88));
    h.context.receive.call(character.socket, dataFrame(0x7ffe, 33));
    old.transport.closeGate.resolve(); character.transport.closeGate.resolve();
    replacement.transport.push(new Uint8Array([99, 0, 0, 0, ...dataFrame(0x7fff, 44)]));
    await microtasks();
    expect(mapReader).toHaveBeenCalledOnce();
    expect(characterReader).toHaveBeenCalledOnce();
    expect(oldReader).not.toHaveBeenCalled();
    expect(h.decoded).toEqual([
      { source: 'character', value: 22 }, { source: 'map', value: 44 },
    ]);
    expect(h.messages).toEqual([]);
    expect(h.context._socket).toBe(replacement.socket);
    expect(replacement.state.closed).toBe(false);
    expect(h.reported).toEqual([]);
  });
});

describe('map socket close racing the return-to-character-select ACK', () => {
  // `closed` can settle before the queued ACK chunk is read; the stream is then
  // cancelled and the ACK is lost, leaving only a bare close of the map socket.
  async function closeOvertakesAck(old: Awaited<ReturnType<ReturnType<typeof fixture>['connect']>>) {
    old.transport.closeGate.resolve();
    old.transport.push(accepted);
    await microtasks();
  }

  it('reproduces a lost ACK reporting a disconnect when no switch was requested', async () => {
    const h = fixture(), old = await h.connect();
    await closeOvertakesAck(old);
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.charInit).not.toHaveBeenCalled();
  });

  it('treats a map close after requesting the switch as the switch itself', async () => {
    const h = fixture(), old = await h.connect();
    h.context.onRestartRequest();
    expect(h.sent).toHaveLength(1);
    await closeOvertakesAck(old);
    expect(h.messages).toEqual([]);
    expect(h.context.console.warn).not.toHaveBeenCalled();
    expect(h.timeline.indexOf('game.cleanup')).toBeGreaterThanOrEqual(0);
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.background).toHaveBeenCalledOnce();
    expect(h.context._socket).toBeNull();
    expect(h.packetCrypt.reset).toHaveBeenCalledOnce();
    expect(h.reported).toEqual([]);
  });

  it('switches exactly once when the ACK is read before the close', async () => {
    const h = fixture(), old = await h.connect();
    h.context.onRestartRequest();
    old.transport.push(accepted); old.transport.eof(); old.transport.closeGate.resolve();
    await microtasks();
    expect(h.messages).toEqual([]);
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.background).toHaveBeenCalledOnce();
  });

  it('keeps reporting a real disconnect after the server refused the switch', async () => {
    const h = fixture(), old = await h.connect();
    h.context.onRestartRequest();
    old.transport.push(refused);
    await microtasks();
    old.transport.closeGate.resolve();
    await microtasks();
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.charInit).not.toHaveBeenCalled();
  });

  it('stops expecting the close once the request window has passed', async () => {
    const h = fixture(), old = await h.connect();
    h.context.onRestartRequest();
    h.clock.now += 10_001;
    await closeOvertakesAck(old);
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.charInit).not.toHaveBeenCalled();
  });

  it('does not leak the expectation into a later map session', async () => {
    const h = fixture(), old = await h.connect();
    h.context.onRestartRequest();
    old.transport.push(accepted);
    await microtasks();
    expect(h.context._zoneCloseExpectedUntil).toBe(0);
    const next = await h.connect();
    await closeOvertakesAck(next);
    expect(h.messages).toEqual(['Disconnected from Server.']);
  });
});

describe('character-switch patch anchors', () => {
  it('preserves unrelated sources and the native disconnect callback', () => {
    const unrelated = 'export const unchanged = true;';
    expect(patchRuntimeCharacterSwitch(unrelated)).toBe(unrelated);
    expect(patchRuntimeNetworkHandoffCleanup(unrelated)).toBe(unrelated);
    expect(declarations(region('src/Network/NetworkManager.js', switchPatched), ['onClose$9']))
      .toBe(declarations(region('src/Network/NetworkManager.js', native), ['onClose$9']));
  });

  it('refuses an upstream ACK condition change and reordered native cleanup', () => {
    const answer = declarations(region('src/Engine/MapEngine.js', native), ['onRestartAnswer']);
    expect(patchRuntimeCharacterSwitch.bind(null, native.replace(answer, answer.replace('!pkt.type', 'pkt.type === 0'))))
      .toThrow('anchor:character-switch:');
    const reordered = answer.replace(/MapRenderer\.free\(\);\s+Renderer\.stop\(\);/, 'Renderer.stop();\n    MapRenderer.free();');
    expect(reordered).not.toBe(answer);
    expect(patchRuntimeCharacterSwitch.bind(null, native.replace(answer, reordered)))
      .toThrow('anchor:character-switch:');
  });

  it('refuses duplicate application, ambiguous regions and changed handoff conditions', () => {
    expect(() => patchRuntimeCharacterSwitch(patched)).toThrow('anchor:character-switch:');
    expect(() => patchRuntimeNetworkHandoffCleanup(patched)).toThrow('anchor:character-switch:');
    expect(() => patchRuntimeCharacterSwitch(native + region('src/Engine/MapEngine.js'))).toThrow('anchor:character-switch:');
    expect(() => patchRuntimeNetworkHandoffCleanup(native + region('src/Network/NetworkManager.js'))).toThrow('anchor:character-switch:');
    const ping = declarations(region('src/Network/NetworkManager.js', native), ['setPing']);
    const changed = ping.replace('_socket !== _sockets[0]', '_socket === _sockets[0]');
    expect(changed).not.toBe(ping);
    expect(() => patchRuntimeNetworkHandoffCleanup(native.replace(ping, changed))).toThrow('anchor:character-switch:');
  });

});

describe('EOF draining the actual native receive continuations', () => {
  it('permanent receive state survives malformed chunk and drains EOF batch', async () => {
    const h = fixture(switchPatched), old = await h.connect();
    h.context.Configs.get = (name: string, fallback: unknown) => name === 'lastroCustomPackets' ? true : fallback;
    h.context.PacketLength_default.getPacketLength = (id: number) => id === 0x7ffc ? -1 : id === 0x00b3 ? 3 : 4;
    h.context.Packets.list[0x7ffc] = { Struct: vi.fn(), callback: vi.fn() };

    h.context.receive.call(old.socket, new Uint8Array([0xfc, 0x7f, 3, 0]));
    expect(old.state.closed).toBe(false);
    expect(h.context._receiveStates.get(old.socket)).toBe(old.state);

    h.context.receive.call(old.socket, dataFrame(0x7fff, 777));
    expect(h.decoded).toContainEqual({ source: 'map', value: 777 });

    h.context.receive.call(old.socket, batchFrames(96, accepted));
    old.transport.eof();
    await microtasks();
    expect(h.decoded.filter(packet => packet.source === 'map')).toHaveLength(33);
    expect(old.state.yieldPending).toBe(true);
    expect(old.state.closed).toBe(false);
    await h.flushReceiveTimers();
    expect(h.decoded.filter(packet => packet.source === 'map').map(packet => packet.value))
      .toEqual([777, ...Array.from({ length: 96 }, (_, index) => index)]);
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.messages).toEqual([]);
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();

    const next = await h.connect();
    h.context.onClose$9.call(old.socket, new Error('Late old socket close'));
    expect(h.context._socket).toBe(next.socket);
    expect(h.context._receiveStates.get(next.socket)).toBe(next.state);
    expect(next.socket.connected).toBe(true);
    expect(next.transport.close).not.toHaveBeenCalled();
    expect(h.messages).toEqual([]);
  });

  it.each([32, 96])('finishes all %s frames and the accepted restart ACK before the final close callback', async count => {
    const h = fixture(), old = await h.connect();
    old.transport.push(batchFrames(count, accepted)); old.transport.eof();
    await microtasks();
    expect(h.decoded).toHaveLength(32);
    expect(old.state.yieldPending).toBe(true);
    expect(old.state.closed).toBe(false);
    expect(h.charInit).not.toHaveBeenCalled();
    expect(h.messages).toEqual([]);
    const timerCount = await h.flushReceiveTimers();
    expect(timerCount).toBeGreaterThan(0);
    expect(timerCount).toBeLessThan(10);
    expect(h.decoded.map(packet => packet.value)).toEqual(Array.from({ length: count }, (_, index) => index));
    expect(h.charInit).toHaveBeenCalledOnce();
    expect(h.background).toHaveBeenCalledOnce();
    expect(h.messages).toEqual([]);
    expect(h.context.console.warn).not.toHaveBeenCalled();
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();
    expect(h.context._socket).toBeNull();
    expect(h.context._sockets).toEqual([]);
    expect(h.timerErrors).toEqual([]);
    expect(h.reported).toEqual([]);
  });

  it('still reports one real EOF after draining a batch without a restart ACK', async () => {
    const h = fixture(), old = await h.connect();
    old.transport.push(batchFrames(96)); old.transport.eof();
    await microtasks();
    expect(h.messages).toEqual([]);
    await h.flushReceiveTimers();
    expect(h.decoded).toHaveLength(96);
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.context.console.warn).toHaveBeenCalledOnce();
    expect(h.charInit).not.toHaveBeenCalled();
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(h.timerErrors).toEqual([]);
    expect(h.reported).toEqual([]);
  });

  it.each(['unknown', 'decoder-throw'] as const)('reports real EOF once even when the pending batch contains an %s frame', async mode => {
    const h = fixture(), old = await h.connect();
    const id = mode === 'unknown' ? 0x7ffd : 0x7ffc;
    if (mode === 'decoder-throw') {
      h.context.Packets.list[id] = {
        Struct: class BrokenFixtureDecoder { constructor() { throw new Error('Fixture decoder failed'); } },
        callback: vi.fn(),
      };
    }
    old.transport.push(batchFrames(32, dataFrame(id, 42))); old.transport.eof();
    await microtasks();
    await h.flushReceiveTimers();
    expect(h.decoded).toHaveLength(32);
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.context.console.warn).toHaveBeenCalledOnce();
    expect(h.charInit).not.toHaveBeenCalled();
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();
    expect(old.transport.close).toHaveBeenCalledOnce();
    // A decoder failure is reported by the receiver itself and no longer escapes into the continuation timer.
    expect(h.timerErrors).toEqual([]);
    if (mode === 'decoder-throw') expect(h.context.console.error).toHaveBeenCalledWith(expect.stringContaining('0x7ffc'),
      expect.objectContaining({ message: 'Fixture decoder failed' }));
    expect(h.reported).toEqual([]);
  });

  it.each([0, 32])('discards a final half packet after %s complete frames without attempting its decoder', async count => {
    const h = fixture(), old = await h.connect();
    const partialDecoder = vi.fn();
    h.context.Packets.list[0x7ffd] = { Struct: partialDecoder, callback: vi.fn() };
    old.transport.push(batchFrames(count, dataFrame(0x7ffd, 42).subarray(0, 3))); old.transport.eof();
    await microtasks();
    await h.flushReceiveTimers();
    expect(h.decoded).toHaveLength(count);
    expect(partialDecoder).not.toHaveBeenCalled();
    expect(h.messages).toEqual(['Disconnected from Server.']);
    expect(h.charInit).not.toHaveBeenCalled();
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();
    expect(h.timerErrors).toEqual([]);
    expect(h.reported).toEqual([]);
  });

  it('deduplicates pending EOF callbacks and permits an intentional cancel before the next receive continuation', async () => {
    const h = fixture(), old = await h.connect();
    const clear = vi.fn(h.context.clearReceiveState);
    h.context.clearReceiveState = clear;
    old.transport.push(batchFrames(96, accepted)); old.transport.eof();
    await microtasks();
    expect(h.decoded).toHaveLength(32);
    expect(h.receiveTimers).toHaveLength(2);
    h.context.onClose$9.call(old.socket, new Error('Repeated EOF notification'));
    expect(h.receiveTimers).toHaveLength(2);
    expect(clear).not.toHaveBeenCalled();
    h.context.close(); h.context.close();
    expect(clear).toHaveBeenCalledOnce();
    await h.flushReceiveTimers();
    old.transport.closeGate.resolve();
    await microtasks();
    expect(clear).toHaveBeenCalledOnce();
    expect(h.decoded).toHaveLength(32);
    expect(h.charInit).not.toHaveBeenCalled();
    expect(h.messages).toEqual([]);
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(h.context._socket).toBeNull();
    expect(h.context._sockets).toEqual([]);
    expect(h.timerErrors).toEqual([]);
    expect(h.reported).toEqual([]);
  });

  it.each(['before', 'after'] as const)('immediately discards the old pending batch when it closes %s the replacement opens', async timing => {
    const h = fixture(), old = await h.connect();
    old.transport.push(batchFrames(96, accepted));
    await microtasks();
    expect(h.decoded).toHaveLength(32);
    expect(old.state.yieldPending).toBe(true);
    const complete = vi.fn();
    h.context.connect('fixture.invalid', 1, complete, true);
    await microtasks();
    const nextSocket = h.sockets.at(-1)!, nextTransport = h.transports.at(-1)!;
    if (timing === 'after') { nextTransport.open(); await microtasks(); }
    old.transport.eof();
    await microtasks();
    expect(old.state.closed).toBe(true);
    expect(old.state.saveBuffer).toBeNull();
    expect(h.receiveTimers).toHaveLength(1);
    if (timing === 'before') { nextTransport.open(); await microtasks(); }
    await h.flushReceiveTimers();
    nextTransport.push(dataFrame(0x7fff, 444));
    await microtasks();
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.charInit).not.toHaveBeenCalled();
    expect(h.decoded).toHaveLength(33);
    expect(h.decoded.at(-1)).toEqual({ source: 'map', value: 444 });
    expect(h.context._socket).toBe(nextSocket);
    expect(h.context._sockets).toEqual([nextSocket]);
    expect(nextSocket.connected).toBe(true);
    expect(nextTransport.close).not.toHaveBeenCalled();
    expect(old.transport.close).toHaveBeenCalledOnce();
    expect(h.messages).toEqual([]);
    expect(h.timerErrors).toEqual([]);
    expect(h.reported).toEqual([]);
  });
});
