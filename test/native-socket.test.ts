import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNativeSocketFactories, NativeSocket, type NativeNetEvent, type NativeSocketDependencies } from '../src/network/native-socket';

const target = { kind: 'tcp', host: 'example.com', port: 26600 } as const;
const packet = (...bytes: number[]) => new Uint8Array(bytes).buffer;

function harness(destination: ConstructorParameters<typeof NativeSocket>[0] = target) {
  let emit!: (event: NativeNetEvent) => void;
  const invoke = vi.fn<NativeSocketDependencies['invoke']>(async cmd => cmd === 'net_open' ? 12 : undefined);
  const reportError = vi.fn();
  const deps = {
    invoke,
    createChannel(onMessage: (event: NativeNetEvent) => void) { emit = onMessage; return 'test-channel'; },
    reportError,
  };
  const socket = new NativeSocket(destination, deps);
  socket.onComplete = vi.fn();
  socket.onClose = vi.fn();
  socket.onMessage = vi.fn();
  return { socket, invoke, deps, reportError, emit: (event: NativeNetEvent) => emit(event), async open() {
    await Promise.resolve();
    emit({ type: 'open' });
    await vi.waitFor(() => expect(socket.connected).toBe(true));
  } };
}

afterEach(() => vi.unstubAllGlobals());

describe('NativeSocket', () => {
  it('does not open a connection when closed before initialization', async () => {
    const { socket, invoke } = harness();
    socket.close();
    await Promise.resolve();
    expect(invoke).not.toHaveBeenCalled();
    expect(socket.onComplete).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('opens once and reports success', async () => {
    const { socket, invoke, open, emit } = harness();
    expect(invoke).not.toHaveBeenCalled();
    await open();
    emit({ type: 'open' });
    expect(invoke).toHaveBeenCalledExactlyOnceWith('net_open', { ...target, onEvent: 'test-channel' });
    expect(socket.onComplete).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('reports open failure once and never calls onClose', async () => {
    const { socket, emit, reportError } = harness();
    await Promise.resolve();
    emit({ type: 'failed', message: 'refused' });
    emit({ type: 'closed', error: 'refused' });
    await vi.waitFor(() => expect(socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'refused' }));
    expect(socket.onClose).not.toHaveBeenCalled();
  });

  it('reports a rejected open command as a connection failure', async () => {
    const { socket, invoke } = harness();
    invoke.mockRejectedValueOnce('Invalid destination');
    await vi.waitFor(() => expect(socket.onComplete).toHaveBeenCalledExactlyOnceWith(false));
    expect(socket.onClose).not.toHaveBeenCalled();
  });

  it('copies the buffer passed to send so the caller can reuse it', async () => {
    const { socket, invoke, open } = harness();
    await open();
    const bytes = packet(1, 2);
    socket.send(bytes);
    new Uint8Array(bytes).fill(0);
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('net_send', { id: 12, bytes: [1, 2] }));
  });

  it('serializes writes in call order', async () => {
    const { socket, invoke, open } = harness();
    await open();
    let ack!: () => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { ack = () => resolve(undefined); }));
    const first = socket.sendAsync(packet(1));
    const second = socket.sendAsync(packet(2));
    await Promise.resolve();
    expect(invoke.mock.calls.slice(1)).toEqual([['net_send', { id: 12, bytes: [1] }]]);
    ack();
    await Promise.all([first, second]);
    expect(invoke.mock.calls.slice(1)).toEqual([
      ['net_send', { id: 12, bytes: [1] }], ['net_send', { id: 12, bytes: [2] }],
    ]);
  });

  it('delivers data events as ArrayBuffer to onMessage without reordering', async () => {
    const { socket, emit, open } = harness();
    await open();
    emit({ type: 'data', bytes: packet(1, 2) });
    emit({ type: 'data', bytes: packet(3) });
    emit({ type: 'closed' });
    emit({ type: 'closed' });
    expect(vi.mocked(socket.onMessage!).mock.calls).toEqual([[packet(1, 2)], [packet(3)]]);
    expect(socket.onClose).toHaveBeenCalledOnce();
    expect(socket.connected).toBe(false);
  });

  it('close is idempotent and drops queued writes', async () => {
    const { socket, invoke, open } = harness();
    await open();
    invoke.mockImplementationOnce(() => new Promise(() => undefined));
    const first = socket.sendAsync(packet(1));
    const second = socket.sendAsync(packet(2));
    await Promise.resolve();
    socket.close();
    socket.close();
    expect((await Promise.allSettled([first, second])).map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(invoke.mock.calls.slice(1)).toEqual([['net_send', { id: 12, bytes: [1] }], ['net_close', { id: 12 }]]);
    expect(socket.onClose).toHaveBeenCalledOnce();
  });

  it('closes once when invoking a write throws synchronously', async () => {
    const { socket, invoke, open } = harness();
    await open();
    invoke.mockImplementationOnce(() => { throw new Error('write unavailable'); });
    await expect(socket.sendAsync(packet(1))).rejects.toThrow('write unavailable');
    expect(socket.onClose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'write unavailable' }));
    expect(invoke).toHaveBeenLastCalledWith('net_close', { id: 12 });
  });

  it('closes a late open without firing a successful connection callback', async () => {
    const { socket, invoke, emit } = harness();
    let returnId!: (id: number) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { returnId = resolve; }));
    await Promise.resolve();
    emit({ type: 'open' });
    socket.close();
    expect(invoke).toHaveBeenCalledOnce();
    returnId(24);
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('net_close', { id: 24 }));
    expect(socket.onComplete).toHaveBeenCalledExactlyOnceWith(false);
    expect(socket.onClose).not.toHaveBeenCalled();
  });

  it('preserves isZone and handoffPending across close', async () => {
    const { socket, open } = harness();
    await open();
    socket.isZone = true;
    socket.handoffPending = true;
    socket.close();
    expect(socket).toMatchObject({ connected: false, isZone: true, handoffPending: true });
  });

  it('relay kind forwards the full wss url and ignores the port', async () => {
    const { deps, invoke, socket } = harness();
    socket.close();
    const url = 'wss://port.lastro.cn/example.com:26600';
    createNativeSocketFactories(deps).relay(url);
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('net_open', { kind: 'relay', host: url, port: 0, relayProtocol: 'auto', onEvent: 'test-channel' });
  });

  it('pauses new sends across recovery without reopening and preserves already encoded writes', async () => {
    const { socket, invoke, emit } = harness({ kind: 'relay', host: 'wss://port.lastro.cn/', port: 0, relayProtocol: 'resume' });
    socket.onState = vi.fn();
    await Promise.resolve();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    await vi.waitFor(() => expect(socket.canSend()).toBe(true));
    emit({ type: 'state', state: { phase: 'reconnecting', protocol: 'resume' } });
    expect(socket.connected).toBe(true);
    expect(socket.canSend()).toBe(false);
    const bytes = packet(1, 2);
    expect(socket.send(bytes)).toBe(true);
    new Uint8Array(bytes).fill(0);
    expect(socket.send(packet(3))).toBe(true);
    emit({ type: 'state', state: { phase: 'recovering', protocol: 'resume' } });
    expect(socket.canSend()).toBe(false);
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume', recoveryCount: 1, recoveryMs: 1200 } });
    expect(socket.canSend()).toBe(true);
    await vi.waitFor(() => expect(invoke.mock.calls.slice(1)).toEqual([
      ['net_send', { id: 12, bytes: [1, 2] }], ['net_send', { id: 12, bytes: [3] }],
    ]));
    expect(socket.onComplete).toHaveBeenCalledExactlyOnceWith(true);
    expect(vi.mocked(socket.onState).mock.calls.map(([state]) => state.phase)).toEqual([
      'connecting', 'connected', 'reconnecting', 'recovering', 'connected',
    ]);
    emit({ type: 'closed' });
    emit({ type: 'closed' });
    expect(socket.onClose).toHaveBeenCalledOnce();
    expect(socket.canSend()).toBe(false);
  });

  it('returns cumulative native receive credit only after ordered delivery', async () => {
    const { socket, invoke, emit } = harness({ kind: 'relay', host: 'wss://port.lastro.cn/', port: 0 });
    await Promise.resolve();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    emit({ type: 'data', bytes: packet(1) });
    emit({ type: 'data', bytes: packet(2) });
    socket.onMessage = vi.fn(() => expect(invoke).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('net_receive', { id: 12, received: 2 }));
    expect(vi.mocked(socket.onMessage).mock.calls).toEqual([[packet(1)], [packet(2)]]);

    socket.onMessage = () => { throw new Error('receive failed'); };
    emit({ type: 'data', bytes: packet(3) });
    expect(invoke.mock.calls.slice(1)).toEqual([
      ['net_receive', { id: 12, received: 2 }], ['net_close', { id: 12 }],
    ]);
    expect(socket.onClose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'receive failed' }));
  });

  it('waits for native shutdown of a resumable relay after detaching its callbacks', async () => {
    const { socket, invoke, emit } = harness({ kind: 'relay', host: 'wss://port.lastro.cn/', port: 0 });
    await Promise.resolve();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    await vi.waitFor(() => expect(socket.connected).toBe(true));
    let finishNativeClose!: (confirmed: boolean) => void;
    invoke.mockReturnValueOnce(new Promise<boolean>(resolve => { finishNativeClose = resolve; }));

    const finished = vi.fn();
    const closing = Promise.resolve(socket.close()).then(finished);
    await Promise.resolve();
    expect(socket.connected).toBe(false);
    expect(invoke).toHaveBeenLastCalledWith('net_close', { id: 12 });
    expect(finished).not.toHaveBeenCalled();

    finishNativeClose(true);
    await closing;
    expect(finished).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('can confirm a previously delivered map reply after the native relay has closed', async () => {
    const { socket, invoke, emit } = harness({ kind: 'relay', host: 'wss://port.lastro.cn/', port: 0 });
    await Promise.resolve();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    await vi.waitFor(() => expect(socket.connected).toBe(true));
    emit({ type: 'data', bytes: packet(0xb3, 0, 1) });
    emit({ type: 'closed', error: 'relay rejected the session' });

    expect(await socket.close()).toBe(false);
    expect(invoke).toHaveBeenCalledOnce();
    invoke.mockResolvedValueOnce(true);
    expect(await socket.close(true)).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('net_close', { id: 12, received: 1, mapRestart: true });
  });

  it('closes before accepting a write that overflows the native staging queue', async () => {
    const { socket, invoke, emit } = harness({ kind: 'relay', host: 'wss://port.lastro.cn/', port: 0 });
    await Promise.resolve();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    await vi.waitFor(() => expect(socket.canSend()).toBe(true));
    expect(socket.send(new ArrayBuffer(1024 * 1024))).toBe(false);
    expect(invoke).toHaveBeenLastCalledWith('net_close', { id: 12 });
    expect(socket.onClose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'Native relay write queue exceeded' }));
  });

  it('gates game sends until the relay releases reserved capacity', async () => {
    const { socket, emit } = harness({ kind: 'relay', host: 'wss://port.lastro.cn/', port: 0 });
    await Promise.resolve();
    emit({ type: 'state', state: { phase: 'connected', protocol: 'resume' } });
    await vi.waitFor(() => expect(socket.canSend()).toBe(true));
    const wireSize = 1024 * 1024;
    await socket.sendAsync(new ArrayBuffer(wireSize - 4));
    expect(socket.canSend()).toBe(false);
    emit({ type: 'capacity', frames: 1, bytes: wireSize });
    expect(socket.canSend()).toBe(true);
  });

  it('normalizes binary messages from the global Tauri channel, including data and EOF received before the id', async () => {
    class Channel {
      constructor(readonly onmessage: (event: unknown) => void) {}
    }
    vi.stubGlobal('__TAURI__', { core: { Channel, invoke: async (_cmd: string, { onEvent }: { onEvent: Channel }) => {
      onEvent.onmessage({ type: 'open' });
      onEvent.onmessage(packet(1, 2));
      onEvent.onmessage({ type: 'closed', error: null });
      return 12;
    } } });
    const socket = new NativeSocket(target);
    const events: unknown[] = [];
    socket.onComplete = success => events.push(success);
    socket.onMessage = buffer => events.push(buffer);
    socket.onClose = error => events.push(error);
    await vi.waitFor(() => expect(events).toEqual([true, packet(1, 2), undefined]));
    expect(socket.connected).toBe(false);
  });

  it('keeps one Tauri relay channel and drops each retired route without affecting its replacement', async () => {
    let shared!: (event: unknown) => void;
    const create = vi.fn();
    class Channel {
      constructor(onMessage: (event: unknown) => void) { shared = onMessage; create(); }
      toJSON() { return '__CHANNEL__:123'; }
    }
    let nextId = 10;
    const invoke = vi.fn<NativeSocketDependencies['invoke']>(async cmd => cmd === 'net_open' ? ++nextId : undefined);
    vi.stubGlobal('__TAURI__', { core: { Channel, invoke } });
    const factories = createNativeSocketFactories();
    const url = 'wss://port.lastro.cn/103.8.222.164:26569';
    const first = factories.relay(url);
    const second = factories.relay(url);
    first.onMessage = vi.fn();
    second.onMessage = vi.fn();
    first.onClose = vi.fn();
    second.onClose = vi.fn();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(create).toHaveBeenCalledOnce();
    expect(invoke.mock.calls.map(([, args]) => args?.onEvent)).toEqual([
      { channel: '__CHANNEL__:123', route: 1 }, { channel: '__CHANNEL__:123', route: 2 },
    ]);
    const event = { type: 'state', state: { phase: 'connected', protocol: 'resume' } };
    shared({ route: 1, event });
    shared({ route: 2, event });
    await vi.waitFor(() => expect(first.connected && second.connected).toBe(true));
    shared(packet(0, 0, 0, 1, 5));
    first.close();
    shared(packet(0, 0, 0, 1, 9));
    shared({ route: 1, event: { type: 'closed' } });
    shared(packet(0, 0, 0, 2, 6));
    expect(first.onMessage).toHaveBeenCalledExactlyOnceWith(packet(5));
    expect(first.onClose).toHaveBeenCalledOnce();
    expect(second.onMessage).toHaveBeenCalledExactlyOnceWith(packet(6));
    expect(second.onClose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('net_receive', { id: 12, received: 1 }));
    second.close();
  });
});
