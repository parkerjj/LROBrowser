import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKoreIntegration } from '../src/kore/kore-integration.mjs';
import { bridgeRecord, objectRecord, packageFixture, TestWorkerStub } from './kore-fixture';
import { createBrowserRelaySocket } from '../src/network/browser-relay-websocket';
import { RELAY_RESUME_PROTOCOL as SUBPROTOCOL, type RelayProtocol } from '../src/network/relay-resume-protocol.mjs';
import { RELAY_WRITE_BUFFER_BYTES, type RelaySessionSocket } from '../src/network/relay-session-socket';

type Greeting = { type: 'open' | 'resume'; token: string; attempt: number; ack: number };

class WebSocketPeer {
  static peers: WebSocketPeer[] = [];
  protocol = '';
  binaryType = '';
  readyState = 0;
  bufferedAmount = 0;
  closedCode?: number;
  onopen?: () => void;
  onmessage?: (event: { data: string | ArrayBuffer }) => void;
  onclose?: (event: { code: number; wasClean: boolean }) => void;
  sent: (string | Uint8Array)[] = [];
  send = vi.fn((message: string | Uint8Array) => { this.sent.push(message); });
  close = vi.fn((code: number) => { this.closedCode = code; this.readyState = 3; });

  constructor(readonly url: string, readonly offer?: string) { WebSocketPeer.peers.push(this); }
  open(protocol = this.offer ?? '') {
    this.protocol = protocol;
    this.readyState = 1;
    this.onopen?.();
  }
  receive(data: string | ArrayBuffer) { this.onmessage?.({ data }); }
  drop(code = 1006, wasClean = code !== 1006) {
    this.readyState = 3;
    this.onclose?.({ code, wasClean });
  }
  control(index = 0): Greeting { return JSON.parse(String(this.sent[index])); }
}

const raw = (...bytes: number[]) => Uint8Array.from(bytes).buffer;
const frame = (sequence: number, ...payload: number[]): ArrayBuffer => {
  const bytes = new Uint8Array(payload.length + 4);
  new DataView(bytes.buffer).setUint32(0, sequence);
  bytes.set(payload, 4);
  return bytes.buffer;
};

// Acts as one upstream TCP byte stream. Its ACK and delivered data survive
// replacement of the physical WebSocket independently of the client's state.
class MockRelay {
  token?: string;
  ack = 0;
  readonly clientData: number[][] = [];
  readonly serverData: ArrayBuffer[] = [];

  attach(ws: WebSocketPeer, notify = true) {
    expect(ws.offer).toBe(SUBPROTOCOL);
    ws.open();
    const greeting = ws.control();
    if (this.token === undefined) {
      expect(greeting.type).toBe('open');
      this.token = greeting.token;
    } else {
      expect(greeting.type).toBe('resume');
      expect(greeting.token).toBe(this.token);
    }
    if (notify) ws.receive(JSON.stringify({ type: 'ready', ack: this.ack }));
    return greeting;
  }

  acceptClientFrame(frame: Uint8Array | string | undefined) {
    if (!(frame instanceof Uint8Array)) throw new Error('Expected binary frame');
    const sequence = new DataView(frame.buffer, frame.byteOffset).getUint32(0);
    if (sequence === this.ack + 1) {
      this.clientData.push(Array.from(frame.subarray(4)));
      this.ack++;
    } else expect(sequence).toBeLessThanOrEqual(this.ack);
  }

  sendServerFrame(ws: WebSocketPeer, ...payload: number[]) {
    const data = frame(this.serverData.length + 1, ...payload);
    this.serverData.push(data);
    ws.receive(data);
  }

  replay(ws: WebSocketPeer, since: number) {
    for (const data of this.serverData.slice(since)) ws.receive(data);
  }
}

const sockets = new Set<RelaySessionSocket>();
async function harness(protocol?: RelayProtocol) {
  const socket = createBrowserRelaySocket('wss://port.lastro.cn/103.8.222.164:26569', protocol, WebSocketPeer as unknown as typeof WebSocket);
  sockets.add(socket);
  const complete = socket.onComplete = vi.fn();
  const close = socket.onClose = vi.fn();
  const data = socket.onMessage = vi.fn();
  const state = socket.onState = vi.fn();
  await Promise.resolve();
  return { socket, complete, close, data, state, first: WebSocketPeer.peers.at(-1)! };
}

beforeEach(() => {
  WebSocketPeer.peers = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
});
afterEach(() => {
  for (const socket of sockets) socket.close();
  sockets.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('browser relay production transport', () => {
  it('keeps KE usable after a valid replay burst completes while the Worker is busy', async () => {
    const fixture = packageFixture('lastro-20211103', {}, 2);
    const worker = new TestWorkerStub();
    const page = Object.assign(new EventTarget(), {
      location: { href: 'http://localhost/' }, fetch: fixture.fetch, crypto: globalThis.crypto,
      performance: { now: () => performance.now() }, console: { log() {} },
    });
    const host = createKoreIntegration({ page, manifest: fixture.executable, createWorker: () => worker });
    try {
      await host.start();
      const init = worker.messages[0]!;
      worker.reply({
        type: 'ready', runtimeSessionId: init.runtimeSessionId, packageId: fixture.manifest.packageId,
        capabilities: { mapStream: true, networkStateVersion: 1, gameDataBatchVersion: 1 },
      });
      host.beginGameSession(77, 'prontera.gat');
      const generation = host.beginMapConnection()!;
      const { socket, first, close } = await harness('resume');
      socket.onState = state => { host.setRelayNetworkState(generation, state); };
      socket.onMessage = bytes => { host.mirrorMapData(generation, bytes); };
      const server = new MockRelay();
      server.attach(first);
      first.drop();
      await vi.advanceTimersByTimeAsync(1000);
      const replacement = WebSocketPeer.peers[1]!;
      server.attach(replacement);
      for (let index = 0; index < 513; index++) {
        server.sendServerFrame(replacement, 0x7f, 0, index & 0xff, index >> 8, 0, 0);
      }
      await Promise.resolve();
      expect(socket.canSend()).toBe(true);
      expect(close).not.toHaveBeenCalled();
      // Let the stub Worker consume all already queued records after the burst.
      for (let index = 0; index < worker.messages.length; index++) {
        const request = worker.messages[index]!;
        if (request.type === 'queue') worker.reply({
          type: 'eventAccepted', runtimeSessionId: init.runtimeSessionId, requestId: request.requestId,
          result: { kind: 'accepted' },
        });
      }
      expect.soft(host.state.connectionNetworkState?.phase, host.state.degradedReason ?? '').toBe('connected');
      expect.soft(host.state.receivedBytes).toBe(513 * 6);
      const records = worker.messages.filter(message => message.type === 'queue').map(bridgeRecord);
      const batches = records.filter(record => record.kind === 'gameDataBatch');
      expect(batches.length).toBeGreaterThan(0);
      const chunks = records.flatMap(record => record.kind === 'gameDataBatch'
        ? (record.chunks as unknown[]).map(objectRecord) : record.kind === 'gameData' ? [record] : []);
      expect(chunks.map(chunk => chunk.sequence)).toEqual(Array.from({ length: 513 }, (_, index) => index));
      expect(chunks.map(chunk => chunk.byteOffset)).toEqual(Array.from({ length: 513 }, (_, index) => index * 6));
      expect(chunks.map(chunk => Array.from(chunk.bytes as Uint8Array))).toEqual(
        Array.from({ length: 513 }, (_, index) => [0x7f, 0, index & 0xff, index >> 8, 0, 0]),
      );
      expect(records.filter(record => record.kind === 'connectionNetworkState').at(-1)).toMatchObject({
        phase: 'connected', nextGameSequence: 0, nextGameByteOffset: 0,
      });
      expect.soft(host.mirrorMapData(generation, Uint8Array.of(0x7f, 0, 0, 0, 0, 0))).toBe(true);
    } finally { host.dispose(); }
  });

  it.each(['connected', 'reconnecting'] as const)('closes at once while %s and leaves the close handshake to the browser', async phase => {
    const { socket, first, close } = await harness('resume');
    new MockRelay().attach(first);
    first.close.mockImplementationOnce(() => { first.readyState = 2; });
    if (phase === 'reconnecting') first.drop();

    expect(socket.close()).toBeUndefined();
    expect(close).toHaveBeenCalledExactlyOnceWith(undefined);
    if (phase === 'connected') expect(first.close).toHaveBeenCalledExactlyOnceWith(1000);
    expect(first.onclose).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resumes on Ready alone while a busy map keeps sending', async () => {
    const { socket, first, data, close } = await harness('resume');
    const server = new MockRelay();
    server.attach(first);
    first.drop();
    await vi.advanceTimersByTimeAsync(1000);
    const replacement = WebSocketPeer.peers[1]!;
    server.attach(replacement);
    expect(socket.canSend()).toBe(true);
    expect(socket.send(raw(5))).toBe(true);
    expect(replacement.sent.at(-1)).toEqual(new Uint8Array(frame(1, 5)));
    // The recovery deadline must not outlive the resumed connection.
    for (let index = 0; index < 700; index++) {
      server.sendServerFrame(replacement, 1);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(data).toHaveBeenCalledTimes(700);
    expect(socket.canSend()).toBe(true);
    expect(close).not.toHaveBeenCalled();
    expect(WebSocketPeer.peers).toHaveLength(2);
  });

  it.each([1001, 1005, 1008, 1009, 1011, 1012, 3000])('retries after close %i like the official client', async code => {
    const { socket, first, close } = await harness('resume');
    const server = new MockRelay();
    server.attach(first);
    first.drop(code);
    await vi.advanceTimersByTimeAsync(1000);
    expect(close).not.toHaveBeenCalled();
    server.attach(WebSocketPeer.peers[1]!);
    expect(socket.canSend()).toBe(true);
  });

  it('keeps a connection whose queued messages arrive after a long main-thread stall', async () => {
    const { socket, first, data } = await harness('resume');
    const server = new MockRelay();
    server.attach(first);
    const now = vi.spyOn(performance, 'now').mockReturnValue(20_000);
    try {
      server.sendServerFrame(first, 6);
      await Promise.resolve();
      expect(data).toHaveBeenCalledExactlyOnceWith(raw(6));
      expect(first.sent.at(-1)).toBe('{"type":"ack","ack":1}');
      expect(first.close).not.toHaveBeenCalled();
      expect(socket.canSend()).toBe(true);
    } finally {
      now.mockRestore();
    }
  });

  it('offers resume by default and waits for an application Ready', async () => {
    const { socket, complete, first } = await harness();
    const server = new MockRelay();
    const greeting = server.attach(first, false);
    expect(first.binaryType).toBe('arraybuffer');
    expect(greeting).toEqual({ type: 'open', token: expect.stringMatching(/^[0-9a-f]{64}$/), attempt: 1, ack: 0 });
    expect(complete).not.toHaveBeenCalled();
    expect(socket.canSend()).toBe(false);
    first.receive('{"type":"ready","ack":0}');
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    expect(socket.canSend()).toBe(true);
    expect(socket.send(raw(7))).toBe(true);
    expect(first.sent[1]).toEqual(new Uint8Array(frame(1, 7)));
  });

  it('uses raw binary for forced legacy without offering a subprotocol', async () => {
    const { socket, complete, data, close, first } = await harness('legacy');
    expect(first.offer).toBeUndefined();
    first.open();
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    socket.send(raw(1, 2));
    first.receive(raw(4, 5));
    await Promise.resolve();
    expect(first.sent).toEqual([new Uint8Array([1, 2])]);
    expect(data).toHaveBeenCalledExactlyOnceWith(raw(4, 5));
    first.drop();
    expect(close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2000);
    expect(WebSocketPeer.peers).toHaveLength(1);
  });

  it('preserves the outage started by the first game write in onComplete', async () => {
    const { socket, first, state } = await harness();
    const server = new MockRelay();
    server.attach(first, false);
    first.send.mockImplementationOnce(() => { throw new Error('wire lost'); });
    socket.onComplete = success => {
      expect(success).toBe(true);
      expect(socket.send(raw(9))).toBe(true);
    };
    first.receive('{"type":"ready","ack":0}');
    expect(state.mock.calls.map(([details]) => details.phase)).toEqual(['reconnecting']);
    await vi.advanceTimersByTimeAsync(1000);
    const next = WebSocketPeer.peers[1]!;
    server.attach(next);
    expect(next.sent[1]).toEqual(new Uint8Array(frame(1, 9)));
    expect(state).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'connected', recoveryMs: 1000 }));
  });

  it('does not retry a terminal close observed after the idle threshold', async () => {
    const { first, close } = await harness();
    new MockRelay().attach(first);
    const now = vi.spyOn(performance, 'now').mockReturnValue(15_000);
    try {
      first.drop(4001);
      expect(close).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 4001 }));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      now.mockRestore();
    }
  });

  it('stages required game replies across a retry while leaving ordinary sends paused', async () => {
    const { socket, first } = await harness();
    const server = new MockRelay();
    server.attach(first);
    first.drop();
    expect(socket.canSend(2)).toBe(false);
    expect(socket.canSend(2, true)).toBe(true);
    expect(socket.send(raw(1))).toBe(false);
    expect(socket.send(raw(2), true)).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    const replacement = WebSocketPeer.peers[1]!;
    server.attach(replacement);
    expect(replacement.sent[1]).toEqual(new Uint8Array(frame(1, 2)));
    expect(socket.send(raw(3), true)).toBe(true);
    expect(replacement.sent[2]).toEqual(new Uint8Array(frame(2, 3)));
  });

  it('redials only when auto observes a valid open without the subprotocol', async () => {
    const { first, complete } = await harness('auto');
    first.open('');
    expect(first.sent).toEqual([]);
    expect(first.close).toHaveBeenCalledExactlyOnceWith(1000);
    expect(WebSocketPeer.peers).toHaveLength(2);
    const second = WebSocketPeer.peers[1]!;
    expect(second.offer).toBeUndefined();
    expect(complete).not.toHaveBeenCalled();
    second.open();
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each(['resume-required', 'unknown-plus', 'network', 'access-denied', 'initial-timeout'] as const)(
    'terminates a %s opening failure without falling back', async cause => {
      const { first, complete } = await harness(cause === 'resume-required' ? 'resume' : 'auto');
      if (cause === 'resume-required') first.open('');
      else if (cause === 'unknown-plus') first.open('unknown');
      else if (cause === 'initial-timeout') await vi.advanceTimersByTimeAsync(15_000);
      else first.drop(cause === 'network' ? 1006 : 1008);
      expect(complete).toHaveBeenCalledExactlyOnceWith(false);
      expect(WebSocketPeer.peers).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('recovers the same byte stream after ACK loss and a failed replay', async () => {
    const { socket, complete, data, close, state, first } = await harness();
    const server = new MockRelay();
    server.attach(first);
    socket.send(raw(11));
    socket.send(raw(12));
    server.acceptClientFrame(first.sent[1]);
    server.sendServerFrame(first, 1, 2);
    await Promise.resolve();
    const lateMessage = first.onmessage;
    const lateClose = first.onclose;
    first.drop();
    expect(socket.connected).toBe(true);
    expect(socket.canSend()).toBe(false);
    expect(socket.send(raw(99))).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);

    const replacement = WebSocketPeer.peers[1]!;
    expect(server.attach(replacement, false)).toMatchObject({ attempt: 2, ack: 1 });
    replacement.send.mockImplementationOnce(() => { throw new Error('wire lost'); });
    replacement.receive('{"type":"ready","ack":1}');
    await vi.advanceTimersByTimeAsync(1000);
    const final = WebSocketPeer.peers[2]!;
    expect(server.attach(final)).toMatchObject({ attempt: 3, ack: 1 });
    expect(final.sent[1]).toEqual(new Uint8Array(frame(2, 12)));
    server.acceptClientFrame(final.sent[1]);

    lateMessage?.({ data: frame(2, 0xff) });
    lateClose?.({ code: 4001, wasClean: false });
    server.replay(final, 0);
    server.sendServerFrame(final, 3, 4);
    await Promise.resolve();
    expect(data.mock.calls).toEqual([[raw(1, 2)], [raw(3, 4)]]);
    expect(final.sent.slice(-2)).toEqual(['{"type":"ack","ack":1}', '{"type":"ack","ack":2}']);
    final.receive('{"type":"ping"}');
    expect(final.sent.at(-1)).toBe('{"type":"pong"}');
    expect(socket.canSend()).toBe(true);
    expect(complete).toHaveBeenCalledExactlyOnceWith(true);
    expect(close).not.toHaveBeenCalled();
    expect(state.mock.calls.map(([details]) => details.phase)).toEqual(['connected', 'reconnecting', 'connected']);
    expect(server.clientData).toEqual([[11], [12]]);
  });

  it.each([1, 5, 15, 30, 60, 90])('holds a single deadline during a %i second outage', async seconds => {
    const { socket, close, first } = await harness('resume');
    const server = new MockRelay();
    server.attach(first);
    first.drop();
    for (let elapsed = 1; elapsed < seconds; elapsed++) {
      await vi.advanceTimersByTimeAsync(1000);
      WebSocketPeer.peers.at(-1)?.drop();
    }
    await vi.advanceTimersByTimeAsync(1000);
    if (seconds < 65) {
      const latest = WebSocketPeer.peers.at(-1)!;
      expect(server.attach(latest)).toMatchObject({ attempt: seconds + 1 });
      expect(socket.canSend()).toBe(true);
      expect(close).not.toHaveBeenCalled();
    } else {
      expect(socket.connected).toBe(false);
      expect(close).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 1006 }));
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('starts recovery on the idle watchdog and rejects a restarted proxy without falling back', async () => {
    const { socket, close, first } = await harness();
    new MockRelay().attach(first);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(socket.canSend()).toBe(false);
    expect(first.close).toHaveBeenCalledExactlyOnceWith(4000);
    await vi.advanceTimersByTimeAsync(1000);
    const next = WebSocketPeer.peers.at(-1)!;
    next.open();
    expect(next.control().type).toBe('resume');
    next.drop(4001);
    expect(close).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 4001 }));
    await vi.advanceTimersByTimeAsync(70_000);
    expect(WebSocketPeer.peers).toHaveLength(2);
  });

  it('pauses on backpressure and cancels all retry timers and old callbacks on pagehide', async () => {
    const page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    const { socket, first, close } = await harness();
    new MockRelay().attach(first);
    first.bufferedAmount = RELAY_WRITE_BUFFER_BYTES;
    expect(socket.canSend()).toBe(false);
    first.drop();
    page.dispatchEvent(new Event('pagehide'));
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(66_000);
    expect(WebSocketPeer.peers).toHaveLength(1);
  });

  it('uses independent tokens, counters and lifecycle across sockets', async () => {
    const a = await harness();
    const b = await harness();
    const one = new MockRelay().attach(a.first);
    const two = new MockRelay().attach(b.first);
    expect(one.token).not.toBe(two.token);
    a.socket.send(raw(1));
    b.socket.send(raw(2));
    expect(a.first.sent[1]).toEqual(new Uint8Array(frame(1, 1)));
    expect(b.first.sent[1]).toEqual(new Uint8Array(frame(1, 2)));
    a.first.receive(frame(0, 3));
    expect(a.close).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 4001 }));
    expect(b.socket.canSend()).toBe(true);
  });
});
