import type { LegacyClientSocket, NetworkSocketState } from './client-socket';
import { RESUME_LIMITS, type RelayProtocol } from './relay-resume-protocol.mjs';

export type NativeNetEvent =
  | { type: 'open' }
  | { type: 'state'; state: NetworkSocketState }
  | { type: 'failed'; message: string }
  | { type: 'data'; bytes: ArrayBuffer }
  | { type: 'capacity'; frames: number; bytes: number }
  | { type: 'closed'; error?: string };

export interface NativeSocketDependencies {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  createChannel(onMessage: (event: NativeNetEvent) => void): unknown;
  subscribeRelay?(onMessage: (event: NativeNetEvent) => void): { onEvent: unknown; unsubscribe(): void };
  schedule?: (callback: () => void) => void;
  reportError?: (error: unknown) => void;
}

interface NativeSocketTarget {
  kind: 'tcp' | 'tls' | 'relay';
  host: string;
  port: number;
  relayProtocol?: RelayProtocol;
}

type TauriNetEvent = NativeNetEvent | ArrayBuffer | { type: 'closed'; error: null };
type RelayChannelEvent = ArrayBuffer | { route: number; event: Exclude<TauriNetEvent, ArrayBuffer> };
interface TauriCore {
  invoke: NativeSocketDependencies['invoke'];
  Channel: new <T>(onMessage: (event: T) => void) => { toJSON(): string };
}

const relayChannels = new WeakMap<TauriCore, {
  channel: string;
  route: number;
  listeners: Map<number, (event: NativeNetEvent) => void>;
}>();

function deliverNativeEvent(event: TauriNetEvent, onMessage: (event: NativeNetEvent) => void): void {
  if (event instanceof ArrayBuffer) onMessage({ type: 'data', bytes: event });
  else if (event.type === 'closed' && event.error === null) onMessage({ type: 'closed' });
  else onMessage(event);
}

function subscribeToRelay(core: TauriCore, onMessage: (event: NativeNetEvent) => void) {
  let state = relayChannels.get(core);
  if (!state) {
    const listeners = new Map<number, (event: NativeNetEvent) => void>();
    const channel = new core.Channel((envelope: RelayChannelEvent) => {
      if (envelope instanceof ArrayBuffer) {
        if (envelope.byteLength <= 4) return;
        const receive = listeners.get(new DataView(envelope).getUint32(0));
        if (receive) deliverNativeEvent(envelope.slice(4), receive);
      } else {
        const receive = listeners.get(envelope.route);
        if (receive) deliverNativeEvent(envelope.event, receive);
      }
    });
    state = { channel: channel.toJSON(), route: 0, listeners };
    relayChannels.set(core, state);
  }
  if (state.route === 0xffff_ffff) throw new Error('Native relay channel routes exhausted');
  const route = ++state.route;
  const { channel, listeners } = state;
  listeners.set(route, onMessage);
  return { onEvent: { channel, route }, unsubscribe: () => { listeners.delete(route); } };
}

function tauriDependencies(): NativeSocketDependencies {
  const core = (globalThis as { __TAURI__?: { core?: TauriCore } }).__TAURI__?.core;
  if (typeof core?.invoke !== 'function' || typeof core.Channel !== 'function') {
    throw new Error('Native networking is unavailable');
  }
  return {
    invoke: (cmd, args) => core.invoke(cmd, args),
    createChannel: onMessage => new core.Channel((event: TauriNetEvent) => deliverNativeEvent(event, onMessage)),
    subscribeRelay: onMessage => subscribeToRelay(core, onMessage),
  };
}

function socketError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

export class NativeSocket implements LegacyClientSocket {
  connected = false;
  isZone?: boolean;
  handoffPending?: boolean;
  onComplete?: (success: boolean) => void;
  onMessage?: (buffer: ArrayBuffer) => void;
  onClose?: (error?: unknown) => void;
  onState?: (state: NetworkSocketState) => void;

  private state: 'opening' | 'open' | 'closed' = 'opening';
  private status: NetworkSocketState = { phase: 'connecting' };
  private id?: number;
  private failure?: Error;
  private pendingEvents: NativeNetEvent[] = [];
  private writeTail: Promise<void> = Promise.resolve();
  private cancelWrite?: (error: Error) => void;
  private reservedWriteFrames = 0;
  private reservedWriteBytes = 0;
  private received = 0;
  private credited = 0;
  private creditPending = false;
  private unsubscribeRelay?: () => void;
  private readonly pageHide = () => this.close();
  private closing?: Promise<boolean>;

  constructor(private readonly target: NativeSocketTarget, private deps?: NativeSocketDependencies) {
    if (target.kind === 'relay') globalThis.addEventListener?.('pagehide', this.pageHide);
    const schedule = deps?.schedule ?? (callback => globalThis.queueMicrotask(callback));
    schedule(() => { void this.initialize(); });
  }

  get openError(): Error | undefined { return this.failure; }

  canSend(bytes = 1, duringRecovery = false): boolean {
    if (!this.connected || (!duringRecovery && this.status.phase !== 'connected')) return false;
    if (this.status.protocol !== 'resume') return true;
    return this.reservedWriteFrames < RESUME_LIMITS.pendingFrames
      && bytes > 0 && bytes + 4 <= RESUME_LIMITS.pendingBytes - this.reservedWriteBytes;
  }

  send(buffer: ArrayBuffer): boolean {
    const pending = this.stageWrite(buffer);
    if (!pending) return false;
    void pending.catch(() => undefined);
    return true;
  }

  /** Resolve after the native write or, for resume, acceptance into replay storage. */
  sendAsync(buffer: ArrayBuffer | Uint8Array): Promise<void> {
    return this.stageWrite(buffer) ?? Promise.reject(this.failure ?? new Error('Native socket is not open'));
  }

  private stageWrite(buffer: ArrayBuffer | Uint8Array): Promise<void> | undefined {
    if (this.state !== 'open') return;
    if (this.status.protocol === 'resume') {
      const size = buffer.byteLength + 4;
      if (buffer.byteLength === 0 || this.reservedWriteFrames >= RESUME_LIMITS.pendingFrames || size > RESUME_LIMITS.pendingBytes - this.reservedWriteBytes) {
        this.finish(new Error('Native relay write queue exceeded'));
        return;
      }
      // Reservations cover both the JS queue and the unacknowledged native replay queue.
      this.reservedWriteFrames++;
      this.reservedWriteBytes += size;
    }
    const bytes = new Uint8Array(buffer instanceof ArrayBuffer ? buffer.slice(0) : buffer);
    const pending = this.writeTail.then(() => this.write(bytes));
    this.writeTail = pending.catch(() => undefined);
    return pending;
  }

  close(mapRestart = false): void | Promise<boolean> {
    if (this.isFinished()) {
      this.cancelWrite?.(this.failure ?? new Error('Native socket is closed'));
      if (mapRestart && this.failure && this.id !== undefined) this.closing = this.closeNative(true);
    } else this.finish(undefined, false, mapRestart);
    if (this.status.protocol === 'resume') return this.closing;
  }

  private async initialize(): Promise<void> {
    // The legacy client installs its callbacks before this microtask runs.
    if (this.state !== 'opening') return;
    this.notify(() => this.onState?.(this.status));
    if (this.isFinished()) return;
    try {
      const deps = this.deps ??= tauriDependencies();
      const receive = (event: NativeNetEvent) => this.receive(event);
      const subscription = this.target.kind === 'relay' ? deps.subscribeRelay?.(receive) : undefined;
      this.unsubscribeRelay = subscription?.unsubscribe;
      const onEvent = subscription?.onEvent ?? deps.createChannel(receive);
      const id = await deps.invoke('net_open', { ...this.target, onEvent });
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) {
        throw new Error('Native socket returned an invalid connection ID');
      }
      this.id = id;
      if (this.isFinished()) {
        await this.closeNative();
        return;
      }
      // The native task may open, deliver bytes, and reach EOF before the
      // command returns. Replay that ordered sequence once the ID is usable.
      const events = this.pendingEvents;
      this.pendingEvents = [];
      for (const event of events) this.receive(event);
    } catch (error) {
      this.finish(socketError(error));
    }
  }

  private isFinished(): boolean {
    return this.state === 'closed';
  }

  private receive(event: NativeNetEvent): void {
    if (this.isFinished()) return;
    if (this.id === undefined) {
      this.pendingEvents.push(event);
      return;
    }
    switch (event.type) {
      case 'open':
        if (this.state === 'opening') this.receiveState({ phase: 'connected' });
        break;
      case 'state':
        this.receiveState(event.state);
        break;
      case 'data':
        if (this.state === 'open') this.receiveData(event.bytes);
        break;
      case 'capacity':
        this.releaseCapacity(event.frames, event.bytes);
        break;
      case 'failed':
        this.finish(new Error(event.message), true);
        break;
      case 'closed':
        this.finish(event.error == null ? undefined : new Error(event.error), true);
        break;
    }
  }

  private receiveState(status: NetworkSocketState): void {
    if (this.state === 'opening' && status.phase !== 'connected') return;
    this.status = status;
    if (this.state === 'opening') {
      this.state = 'open';
      this.connected = true;
      this.notify(() => this.onComplete?.(true));
    }
    if (!this.isFinished()) this.notify(() => this.onState?.(status));
  }

  private receiveData(bytes: ArrayBuffer): void {
    if (this.status.protocol !== 'resume') {
      this.notify(() => this.onMessage?.(bytes));
      return;
    }
    try {
      if (!this.onMessage) throw new Error('Native relay has no receive handler');
      this.onMessage(bytes);
      this.received++;
    } catch (error) {
      this.finish(socketError(error));
      return;
    }
    if (this.isFinished() || this.creditPending) return;
    this.creditPending = true;
    globalThis.queueMicrotask(() => { void this.creditData(); });
  }

  private async creditData(): Promise<void> {
    try {
      while (this.id !== undefined && !this.isFinished() && this.credited < this.received) {
        const received = this.received;
        await this.deps!.invoke('net_receive', { id: this.id, received });
        this.credited = received;
      }
    } catch (error) {
      this.finish(socketError(error));
    } finally {
      this.creditPending = false;
    }
  }

  private releaseCapacity(frames: number, bytes: number): void {
    if (!Number.isSafeInteger(frames) || frames < 1 || frames > this.reservedWriteFrames ||
        !Number.isSafeInteger(bytes) || bytes < frames * 5 || bytes > this.reservedWriteBytes) {
      this.finish(new Error('Invalid native relay write capacity'));
      return;
    }
    this.reservedWriteFrames -= frames;
    this.reservedWriteBytes -= bytes;
  }

  private async write(bytes: Uint8Array): Promise<void> {
    if (this.state !== 'open') throw this.failure ?? new Error('Native socket is closed');
    try {
      await new Promise<void>((resolve, reject) => {
        this.cancelWrite = reject;
        void this.deps!.invoke('net_send', { id: this.id, bytes: Array.from(bytes) }).then(() => resolve(), reject);
      });
    } catch (cause) {
      const error = socketError(cause);
      this.finish(error);
      throw error;
    } finally {
      this.cancelWrite = undefined;
    }
  }

  private finish(error?: Error, fromPeer = false, mapRestart = false): void {
    if (this.isFinished()) return;
    const wasOpen = this.state === 'open';
    this.state = 'closed';
    this.status = { ...this.status, phase: 'closed' };
    this.connected = false;
    if (this.target.kind === 'relay') globalThis.removeEventListener?.('pagehide', this.pageHide);
    this.unsubscribeRelay?.();
    this.unsubscribeRelay = undefined;
    this.failure = error;
    this.pendingEvents = [];
    // A clean EOF can cross the reply to a successful write in IPC. Let
    // that write settle so the caller can read the buffered response.
    if (!fromPeer || error) this.cancelWrite?.(error ?? new Error('Native socket is closed'));
    if (fromPeer) {
      const resumable = this.status.protocol === 'resume';
      // A delivered map packet can still be waiting in the game parser's queue.
      if (!resumable || !error) this.id = undefined;
      if (resumable) this.closing = Promise.resolve(!error);
    } else if (!error && this.status.protocol === 'resume') {
      // The map restart handler can close while onMessage is delivering its ACK.
      this.closing = Promise.resolve().then(() => this.closeNative(mapRestart));
    } else this.closing = this.closeNative();
    this.notify(() => this.onState?.(this.status));
    if (wasOpen) {
      this.notify(() => this.onClose?.(error));
    } else {
      this.notify(() => this.onComplete?.(false));
      if (error) this.report(error);
    }
  }

  private async closeNative(mapRestart = false): Promise<boolean> {
    const id = this.id;
    if (id === undefined) return false;
    this.id = undefined;
    try {
      const args: Record<string, unknown> = { id };
      if (this.received > this.credited) args.received = this.received;
      if (mapRestart) args.mapRestart = true;
      return await this.deps!.invoke('net_close', args) === true;
    } catch (error) {
      this.report(error);
      return false;
    }
  }

  private notify(callback: () => void): void {
    try { callback(); } catch (error) { this.report(error); }
  }

  private report(error: unknown): void {
    if (this.deps?.reportError) this.deps.reportError(error);
    else globalThis.reportError?.(error);
  }
}

export function createNativeSocketFactories(deps?: NativeSocketDependencies): {
  direct: (host: string, port: number) => LegacyClientSocket;
  relay: (url: string, protocol?: RelayProtocol) => LegacyClientSocket;
} {
  return {
    direct: (host, port) => new NativeSocket({ kind: 'tcp', host, port }, deps),
    relay: (url, relayProtocol = 'auto') => new NativeSocket({ kind: 'relay', host: url, port: 0, relayProtocol }, deps),
  };
}
