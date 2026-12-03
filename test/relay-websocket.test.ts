import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { makeTLSClient } from '@reclaimprotocol/tls';
import { createRelaySocket } from '../src/network/relay-websocket';
import type { RelayProtocol } from '../src/network/relay-resume-protocol.mjs';

// Exercise the WebSocket handshake and framing independently of TLS internals;
// direct-tls-live.test.ts verifies the real relay over TCP/443.
const tlsIdentity = vi.fn();
const transparentTls = ((opts: Parameters<typeof makeTLSClient>[0]) => {
  tlsIdentity(opts.host, opts.verifyServerCertificate);
  return ({
    async startHandshake() { opts.onHandshake?.(); },
    async handleReceivedBytes(data: Uint8Array) { opts.onApplicationData?.(data); },
    async write(data: Uint8Array) {
      await opts.write({ header: data, content: new Uint8Array() }, { type: 'plaintext' });
    },
  });
}) as typeof makeTLSClient;

const ascii = (value: string) => new TextEncoder().encode(value);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.byteLength; }
  return result;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(value => { resolve = value; });
  return { promise, resolve };
}

function serverFrame(opcode: number, payload: ArrayLike<number>, fin = true): Uint8Array {
  const body = Uint8Array.from(payload);
  const first = (fin ? 0x80 : 0) | opcode;
  const head = body.length < 126 ? [first, body.length] : [first, 126, body.length >> 8, body.length & 0xff];
  return concatBytes(Uint8Array.from(head), body);
}

function clientFrame(bytes: Uint8Array) {
  expect(bytes[1]! & 0x80).toBe(0x80);
  let length = bytes[1]! & 0x7f;
  let offset = 2;
  if (length === 126) { length = (bytes[2]! << 8) | bytes[3]!; offset = 4; }
  if (length === 127) { length = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(2)); offset = 10; }
  const mask = bytes.subarray(offset, offset + 4);
  const payload = [...bytes.subarray(offset + 4, offset + 4 + length)].map((byte, index) => byte ^ mask[index & 3]!);
  return { fin: (bytes[0]! & 0x80) !== 0, opcode: bytes[0]! & 0x0f, payload };
}

function upgradeResponse(request: string, options: { accept?: string; extraHeaders?: string[]; upgrade?: string } = {}): Uint8Array {
  const key = /Sec-WebSocket-Key: (\S+)\r\n/.exec(request)![1]!;
  const expected = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  return ascii([
    'HTTP/1.1 101 Switching Protocols',
    `Upgrade: ${options.upgrade ?? 'websocket'}`,
    'Connection: keep-alive, upgrade',
    `Sec-WebSocket-Accept: ${options.accept ?? expected}`,
    ...options.extraHeaders ?? [],
    '', '',
  ].join('\r\n'));
}

function harness(options: {
  relayProtocol?: RelayProtocol;
  deferOpen?: boolean;
  rejectCloseWhileOpening?: boolean;
  openTimeoutMs?: number;
  write?: (chunk: Uint8Array) => void | Promise<void>;
  close?: () => void | Promise<void>;
} = {}) {
  const constructorArgs: unknown[][] = [];
  const attempts: FakeTcp[] = [];
  class FakeTcp {
    readonly writes: Uint8Array[] = [];
    readonly released = { readable: false, writable: false };
    readonly lockedCloses: boolean[] = [];
    readonly opened: Promise<{ readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }>;
    readonly closed = new Promise<void>(() => undefined);
    readable?: ReadableStream<Uint8Array>;
    writable?: WritableStream<Uint8Array>;
    server!: ReadableStreamDefaultController<Uint8Array>;
    open: () => void;
    private opening = true;
    close = vi.fn(async () => {
      if (this.opening && options.rejectCloseWhileOpening) throw new DOMException('TCP is still opening', 'InvalidStateError');
      const locked = Boolean(this.readable?.locked || this.writable?.locked);
      this.lockedCloses.push(locked);
      if (locked) throw new TypeError('TCP streams are still locked');
      await options.close?.();
    });
    constructor(...args: unknown[]) {
      constructorArgs.push(args);
      attempts.push(this);
      const readable = new ReadableStream<Uint8Array>({
        start: controller => { this.server = controller; },
        cancel: () => { this.released.readable = true; },
      });
      const writable = new WritableStream<Uint8Array>({
        write: chunk => { this.writes.push(chunk.slice()); return options.write?.(chunk); },
        abort: () => { this.released.writable = true; },
      });
      this.readable = readable;
      this.writable = writable;
      const { promise, resolve } = deferred<{ readable: typeof readable; writable: typeof writable }>();
      this.opened = promise;
      this.open = () => {
        this.opening = false;
        resolve({ readable, writable });
      };
      if (!options.deferOpen) this.open();
    }
  }
  const socket = createRelaySocket('wss://port.lastro.cn/103.8.222.164:26569', {
    TCPSocket: FakeTcp,
    tlsClientFactory: transparentTls,
    userAgent: 'Mozilla/5.0 Test Chrome',
    relayProtocol: options.relayProtocol ?? 'legacy',
    openTimeoutMs: options.openTimeoutMs,
  });
  socket.onComplete = vi.fn();
  socket.onMessage = vi.fn();
  socket.onClose = vi.fn();
  const request = async (attempt = 0) => {
    await vi.waitFor(() => expect(attempts[attempt]?.writes.length).toBeGreaterThan(0));
    return text(attempts[attempt]!.writes[0]!);
  };
  const messages = () => vi.mocked(socket.onMessage!).mock.calls.map(call => [...new Uint8Array(call[0])]);
  return {
    socket, attempts, constructorArgs, request, messages,
    get writes() { return attempts[0]!.writes; },
    get released() { return attempts[0]!.released; },
    get lockedCloses() { return attempts[0]!.lockedCloses; },
    send: (bytes: Uint8Array, attempt = 0) => attempts[attempt]!.server.enqueue(bytes),
  };
}

const selectedResume = { extraHeaders: ['Sec-WebSocket-Protocol: wsproxy.resume.v1'] };

describe('official relay WebSocket over Direct TCP + TLS', () => {
  it('upgrades with the official Origin and browser UA over verified TLS, then relays binary messages', async () => {
    const h = harness();
    const request = await h.request();
    expect(h.constructorArgs[0]!.slice(0, 2)).toEqual(['port.lastro.cn', 443]);
    expect(tlsIdentity).toHaveBeenLastCalledWith('port.lastro.cn', true);
    expect(request).toMatch(/^GET \/103\.8\.222\.164:26569 HTTP\/1\.1\r\n/);
    expect(request).toContain('Host: port.lastro.cn\r\n');
    expect(request).toContain('Upgrade: websocket\r\n');
    expect(request).toContain('Sec-WebSocket-Version: 13\r\n');
    expect(request).toContain('Origin: https://game.lastro.cn\r\n');
    expect(request).toContain('User-Agent: Mozilla/5.0 Test Chrome\r\n');
    expect(request).not.toContain('Sec-WebSocket-Protocol:');
    // The first game bytes may share a TLS record with the upgrade response.
    h.send(concatBytes(upgradeResponse(request), serverFrame(2, [1, 2, 3])));
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(true));
    await vi.waitFor(() => expect(h.messages()).toEqual([[1, 2, 3]]));
    h.socket.send(new Uint8Array([9, 8, 7]).buffer);
    await vi.waitFor(() => expect(h.writes).toHaveLength(2));
    expect(clientFrame(h.writes[1]!)).toEqual({ fin: true, opcode: 2, payload: [9, 8, 7] });
    h.socket.close();
  });

  it('reassembles split, extended-length and fragmented frames and answers ping', async () => {
    const h = harness();
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    const large = Array.from({ length: 300 }, (_, index) => index & 0xff);
    const frame = serverFrame(2, large);
    h.send(frame.subarray(0, 3));
    h.send(frame.subarray(3));
    h.send(concatBytes(serverFrame(9, [5]), serverFrame(2, [1], false), serverFrame(0, [2])));
    await vi.waitFor(() => expect(h.messages()).toEqual([large, [1, 2]]));
    await vi.waitFor(() => expect(h.writes.map(clientFrameOrNull).filter(Boolean)).toContainEqual({ fin: true, opcode: 10, payload: [5] }));
    h.socket.close();
  });

  it('handles a fragmented Ready and sequenced bytes carried with the resume upgrade', async () => {
    const h = harness({ relayProtocol: 'resume' });
    const request = await h.request();
    expect(request).toContain('Sec-WebSocket-Protocol: wsproxy.resume.v1\r\n');
    const response = upgradeResponse(request, selectedResume);
    const ready = ascii('{"type":"ready","ack":0}');
    const split = ready.indexOf(0x61); // Split before the first 'a' in the JSON.
    h.send(response.subarray(0, response.length - 3));
    h.send(concatBytes(
      response.subarray(response.length - 3),
      serverFrame(1, ready.subarray(0, split), false),
      serverFrame(9, [42]),
      serverFrame(0, ready.subarray(split)),
      serverFrame(2, [0, 0, 0, 1, 7]),
    ));
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(true));
    await vi.waitFor(() => expect(h.messages()).toEqual([[7]]));
    await vi.waitFor(() => expect(h.writes).toHaveLength(4));
    const opening = clientFrame(h.writes[1]!);
    expect(opening.opcode).toBe(1);
    expect(JSON.parse(text(Uint8Array.from(opening.payload)))).toEqual({ type: 'open', token: expect.stringMatching(/^[0-9a-f]{64}$/), attempt: 1, ack: 0 });
    expect(clientFrame(h.writes[2]!)).toEqual({ fin: true, opcode: 10, payload: [42] });
    expect(clientFrame(h.writes[3]!)).toEqual({ fin: true, opcode: 1, payload: [...ascii('{"type":"ack","ack":1}')] });
    h.socket.close();
  });

  it('keeps the resumable transport open until the normal close response arrives', async () => {
    const h = harness({ relayProtocol: 'resume' });
    h.send(upgradeResponse(await h.request(), selectedResume));
    h.send(serverFrame(1, ascii('{"type":"ready","ack":0}')));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));

    const finished = vi.fn();
    const closing = Promise.resolve(h.socket.close()).then(finished);
    await vi.waitFor(() => expect(clientFrame(h.writes.at(-1)!)).toMatchObject({ opcode: 8, payload: [3, 232] }));
    expect(finished).not.toHaveBeenCalled();
    expect(h.released.readable).toBe(false);

    h.send(serverFrame(8, [3, 232]));
    await closing;
    expect(finished).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.released.readable).toBe(true);
    expect(h.lockedCloses).toEqual([false]);
  });

  it('waits for the unlocked native TCP socket to close before confirming shutdown', async () => {
    const nativeClosed = deferred<void>();
    const h = harness({ relayProtocol: 'resume', close: () => nativeClosed.promise });
    h.send(upgradeResponse(await h.request(), selectedResume));
    h.send(serverFrame(1, ascii('{"type":"ready","ack":0}')));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));

    const finished = vi.fn();
    const closing = Promise.resolve(h.socket.close()).then(finished);
    await vi.waitFor(() => expect(clientFrame(h.writes.at(-1)!)).toMatchObject({ opcode: 8, payload: [3, 232] }));
    h.send(serverFrame(8, [3, 232]));
    try {
      await vi.waitFor(() => expect(h.lockedCloses).toEqual([false]));
      expect(finished).not.toHaveBeenCalled();
    } finally {
      nativeClosed.resolve();
    }
    await closing;
    expect(finished).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('reports an unconfirmed shutdown when the final relay ACK blocks the close frame', async () => {
    const blocked = deferred<void>();
    const h = harness({ relayProtocol: 'resume', write: bytes => {
      if (bytes[0] === 0x81 && text(Uint8Array.from(clientFrame(bytes).payload)) === '{"type":"ack","ack":1}') {
        return blocked.promise;
      }
    } });
    h.send(upgradeResponse(await h.request(), selectedResume));
    h.send(concatBytes(serverFrame(1, ascii('{"type":"ready","ack":0}')), serverFrame(2, [0, 0, 0, 1, 7])));
    await vi.waitFor(() => expect(h.messages()).toEqual([[7]]));

    try {
      expect(await h.socket.close()).toBe(false);
      expect(h.released.readable).toBe(true);
      expect(h.writes.slice(1).map(bytes => clientFrame(bytes).opcode)).toEqual([1, 1]);
    } finally {
      blocked.resolve();
    }
  });

  it.each(['before', 'during'])('waits for the local Close write when the peer closes %s local shutdown', async timing => {
    const blocked = deferred<void>();
    const h = harness({ relayProtocol: 'resume', write: bytes => bytes[0] === 0x88 ? blocked.promise : undefined });
    h.send(upgradeResponse(await h.request(), selectedResume));
    h.send(serverFrame(1, ascii('{"type":"ready","ack":0}')));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));

    const finished = vi.fn();
    const close = () => Promise.resolve(h.socket.close()).then(finished);
    let closing = timing === 'during' ? close() : undefined;
    try {
      h.send(serverFrame(8, [3, 232]));
      await vi.waitFor(() => expect(clientFrame(h.writes.at(-1)!)).toMatchObject({ opcode: 8, payload: [3, 232] }));
      closing ??= close();
      await Promise.resolve();
      expect(finished).not.toHaveBeenCalled();
    } finally {
      blocked.resolve();
    }
    await closing;
    expect(finished).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each([1000, 4001])('ends the relay session on peer Close %i even if the reply write fails', async code => {
    const h = harness({ relayProtocol: 'resume', write: bytes => {
      if (bytes[0] === 0x88) throw new Error('TCP write failed');
    } });
    h.send(upgradeResponse(await h.request(), selectedResume));
    h.send(serverFrame(1, ascii('{"type":"ready","ack":0}')));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));

    try {
      h.send(serverFrame(8, [code >> 8, code & 0xff]));
      await vi.waitFor(() => expect(h.socket.onClose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code })));
      expect(await h.socket.close()).toBe(false);
      expect(h.attempts).toHaveLength(1);
    } finally {
      h.socket.close();
    }
  });

  it('redials legacy after a verified upgrade omits the resume selection', async () => {
    const h = harness({ relayProtocol: 'auto' });
    const probe = await h.request();
    expect(probe).toContain('Sec-WebSocket-Protocol: wsproxy.resume.v1\r\n');
    h.send(concatBytes(upgradeResponse(probe), serverFrame(2, [1])));
    const legacy = await h.request(1);
    expect(legacy).not.toContain('Sec-WebSocket-Protocol:');
    expect(h.socket.onComplete).not.toHaveBeenCalled();
    expect(h.messages()).toEqual([]);
    expect(h.writes.slice(1).map(clientFrame).every(frame => frame.opcode === 8)).toBe(true);
    h.send(concatBytes(upgradeResponse(legacy), serverFrame(2, [2])), 1);
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(true));
    await vi.waitFor(() => expect(h.messages()).toEqual([[2]]));
    expect(h.attempts).toHaveLength(2);
    h.socket.close();
  });

  it('fails forced resume when the response omits the subprotocol', async () => {
    const h = harness({ relayProtocol: 'resume' });
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
    expect(h.attempts).toHaveLength(1);
  });

  it.each([
    ['empty protocol selection', { extraHeaders: ['Sec-WebSocket-Protocol: '] }],
    ['unexpected protocol selection', { extraHeaders: ['Sec-WebSocket-Protocol: wsproxy.resume.v2'] }],
    ['duplicate protocol selection', { extraHeaders: [...selectedResume.extraHeaders, ...selectedResume.extraHeaders] }],
    ['unsolicited extension', { extraHeaders: ['Sec-WebSocket-Extensions: permessage-deflate'] }],
    ['incorrect Upgrade header', { upgrade: 'h2c' }],
    ['oversized response header', { extraHeaders: [`X-Filler: ${'x'.repeat(16 * 1024)}`] }],
  ])('fails auto upgrade on %s', async (_label, options) => {
    const h = harness({ relayProtocol: 'auto' });
    h.send(upgradeResponse(await h.request(), options));
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
    expect(h.attempts).toHaveLength(1);
  });

  it('replies to a peer Close with its code and reason before releasing the streams', async () => {
    const h = harness();
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    const payload = [0x03, 0xe8, ...ascii('done')];
    h.send(serverFrame(8, payload));
    await vi.waitFor(() => expect(h.socket.onClose).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(h.released).toEqual({ readable: true, writable: true }));
    expect(h.writes.slice(1).map(clientFrame)).toEqual([{ fin: true, opcode: 8, payload }]);
  });

  it.each([
    ['masked frame', [0x82, 0x80], 1002],
    ['reserved opcode', [0x83, 0x00], 1002],
    ['unexpected continuation', [0x80, 0x00], 1002],
    ['noncanonical 16-bit length', [0x82, 126, 0, 1, 42], 1002],
    ['noncanonical 64-bit length', [0x82, 127, 0, 0, 0, 0, 0, 0, 0, 1, 42], 1002],
    ['oversized data frame', [0x82, 127, 0, 0, 0, 0, 1, 0, 0, 1], 1009],
    ['fragmented ping', [0x09, 0x00], 1002],
    ['oversized ping', [0x89, 126], 1002],
    ['invalid Close code', [0x88, 0x02, 0x03, 0xee], 1002],
    ['invalid UTF-8 text', [0x81, 0x02, 0xc3, 0x28], 1007],
  ])('fails an open socket on a %s', async (_label, frame, code) => {
    const h = harness();
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    h.send(Uint8Array.from(frame));
    await vi.waitFor(() => expect(h.socket.onClose).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(h.released).toEqual({ readable: true, writable: true }));
    expect(h.writes.slice(1).map(clientFrame)).toEqual([{ fin: true, opcode: 8, payload: [code >> 8, code & 0xff] }]);
  });

  it('bounds the number of empty continuations retained by one message', async () => {
    const h = harness();
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    h.send(concatBytes(serverFrame(2, [42], false), new Uint8Array(2 * 16_384)));
    await vi.waitFor(() => expect(h.socket.onClose).toHaveBeenCalledTimes(1));
    expect(h.messages()).toEqual([]);
  });

  it('fails the open when the relay refuses the upgrade', async () => {
    const h = harness();
    await h.request();
    h.send(ascii('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'));
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
    expect(h.socket.connected).toBe(false);
    await vi.waitFor(() => expect(h.released).toEqual({ readable: true, writable: true }));
  });

  it('rejects a mismatched Sec-WebSocket-Accept', async () => {
    const h = harness();
    h.send(upgradeResponse(await h.request(), { accept: 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=' }));
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
  });

  it('releases the TCP streams when the game closes the socket', async () => {
    const h = harness();
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    h.socket.close();
    await vi.waitFor(() => expect(h.released).toEqual({ readable: true, writable: true }));
    expect(h.socket.connected).toBe(false);
  });

  it('releases a late TCP open after game cancellation without starting the upgrade', async () => {
    const h = harness({ deferOpen: true });
    await vi.waitFor(() => expect(h.attempts).toHaveLength(1));
    h.socket.close();
    h.attempts[0]!.open();
    await vi.waitFor(() => expect(h.released).toEqual({ readable: true, writable: true }));
    expect(h.writes).toEqual([]);
  });

  it('times out a pending TCP open and disposes its late streams', async () => {
    const h = harness({ deferOpen: true, rejectCloseWhileOpening: true, openTimeoutMs: 40 });
    await vi.waitFor(() => expect(h.socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
    h.attempts[0]!.open();
    await vi.waitFor(() => expect(h.lockedCloses).toEqual([false]));
    await vi.waitFor(() => expect(h.released).toEqual({ readable: true, writable: true }));
    expect(h.writes).toEqual([]);
  });

  it('preserves queued write order and payload copies while the writer is blocked', async () => {
    const blocked = deferred<void>();
    const h = harness({ write: bytes => (bytes[0] === 0x82 ? blocked.promise : undefined) });
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    try {
      const packet = Uint8Array.of(1);
      h.socket.send(packet.buffer);
      packet[0] = 2;
      h.socket.send(packet.buffer);
      await vi.waitFor(() => expect(h.writes).toHaveLength(2));
      h.send(serverFrame(9, [3]));
    } finally {
      blocked.resolve();
    }
    await vi.waitFor(() => expect(h.writes.slice(1).map(clientFrame)).toEqual([
      { fin: true, opcode: 2, payload: [1] },
      { fin: true, opcode: 2, payload: [2] },
      { fin: true, opcode: 10, payload: [3] },
    ]));
    h.socket.close();
  });

  it('cleans up a close when the active write has stopped making progress', async () => {
    const blocked = deferred<void>();
    const h = harness({ write: bytes => (bytes[0] === 0x82 ? blocked.promise : undefined) });
    h.send(upgradeResponse(await h.request()));
    await vi.waitFor(() => expect(h.socket.connected).toBe(true));
    try {
      h.socket.send(Uint8Array.of(1).buffer);
      await vi.waitFor(() => expect(h.writes).toHaveLength(2));
      h.socket.close();
      await vi.waitFor(() => expect(h.released.readable).toBe(true), { timeout: 2_000 });
    } finally {
      blocked.resolve();
    }
    await vi.waitFor(() => expect(h.released.writable).toBe(true));
    expect(h.writes.slice(1).map(clientFrame)).toEqual([{ fin: true, opcode: 2, payload: [1] }]);
  });

  it('only accepts official WSS relay URLs', () => {
    expect(() => createRelaySocket('ws://port.lastro.cn/103.8.222.164:26569')).toThrow('官方 WSS');
    expect(() => createRelaySocket('wss://attacker.invalid/103.8.222.164:26569')).toThrow('官方 WSS');
    expect(() => createRelaySocket('wss://lastro.cn.attacker.invalid/x')).toThrow('官方 WSS');
    expect(() => createRelaySocket('wss://port.lastro.cn:8443/x')).toThrow('官方 WSS');
  });
});

function clientFrameOrNull(bytes: Uint8Array) {
  return text(bytes).startsWith('GET ') ? null : clientFrame(bytes);
}
