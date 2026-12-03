import type { LegacyClientSocket, NetworkSocketState } from './client-socket';
import { RESUME_LIMITS, ResumableRelaySession, normalizeRelayProtocol, type RelayProtocol } from './relay-resume-protocol.mjs';

export type RelayWireProtocol = 'resume' | 'legacy';
export const RELAY_MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
export const RELAY_WRITE_BUFFER_BYTES = 2 * RESUME_LIMITS.pendingBytes;
export const RELAY_CLOSE_WAIT_MS = 1_000;

export interface RelayPhysicalEvents {
  open(protocol: RelayWireProtocol): void;
  message(data: Uint8Array | string): void;
  activity?(): void;
  close(code: number, terminal?: boolean, confirmed?: boolean): void;
}

export interface RelayPhysical {
  canSend(bytes: number): boolean;
  // Accept into a bounded FIFO. The adapter reports asynchronous write failure via close().
  send(data: Uint8Array | string): boolean;
  close(code: number, waitForPeer?: boolean): void | Promise<boolean>;
}

function relayError(code: number, message: string): Error & { code: number } {
  return Object.assign(new Error(message), { code });
}

const terminalCodes = new Set([1000, 1002, 1003, 1007, 1008, 1009, 1010, 4001]);

export class RelaySessionSocket implements LegacyClientSocket {
  connected = false;
  isZone?: boolean;
  handoffPending?: boolean;
  onComplete?: (success: boolean) => void;
  onMessage?: (buffer: ArrayBuffer) => void;
  onClose?: (error?: unknown) => void;
  onState?: (state: NetworkSocketState) => void;

  private readonly preference: RelayProtocol;
  private protocol: RelayWireProtocol;
  private session?: ResumableRelaySession;
  private wire?: RelayPhysical;
  private generation = 0;
  private closed = false;
  private closing: void | Promise<boolean> = undefined;
  private attemptAt = 0;
  private watchdog?: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  private recoveryCount = 0;
  private recoveryAt: number | null = null;
  private firstRecoveryPingAt: number | null = null;
  private lastInputAt = 0;
  private readonly input: Uint8Array<ArrayBuffer>[] = [];
  private inputBytes = 0;
  private drainScheduled = false;
  private phase: NetworkSocketState['phase'] = 'connecting';

  constructor(
    private readonly connect: (protocol: RelayWireProtocol, events: RelayPhysicalEvents) => RelayPhysical,
    protocol: RelayProtocol = 'auto',
  ) {
    this.preference = normalizeRelayProtocol(protocol);
    this.protocol = this.preference === 'legacy' ? 'legacy' : 'resume';
    globalThis.addEventListener?.('pagehide', this.pageHide);
    queueMicrotask(() => {
      if (this.closed) return;
      try {
        if (this.protocol === 'resume') {
          const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
          this.session = new ResumableRelaySession(Array.from(bytes, value => value.toString(16).padStart(2, '0')).join(''));
        }
        this.watchdog = setInterval(() => this.tick(), RESUME_LIMITS.recoveryQuietMs);
        this.startAttempt();
      } catch {
        this.finish(relayError(4001, '中转连接启动失败'));
      }
    });
  }

  canSend(bytes = 1, duringRecovery = false): boolean {
    if (!this.connected || bytes <= 0) return false;
    const session = this.session;
    if (!session) return !!this.wire?.canSend(bytes);
    const timeout = session.timeout(performance.now());
    if (!session.canEnqueue(bytes, duringRecovery) || timeout === 'resume-expired') return false;
    if (duringRecovery) return true;
    return this.phase === 'connected' && !timeout && !!this.wire?.canSend(bytes + 4);
  }

  send(buffer: ArrayBuffer, duringRecovery = false): boolean {
    if (!this.connected || (this.phase !== 'connected' && !duringRecovery) || buffer.byteLength === 0) return false;
    const bytes = new Uint8Array(buffer);
    if (!this.session) return this.transmit(bytes);
    try {
      const frame = this.session.enqueue(bytes, duringRecovery);
      if (this.phase !== 'reconnecting' && this.transmit(frame)) this.session.markOffered(frame);
      // The logical queue keeps the original bytes even when the physical write fails.
      return true;
    } catch {
      this.finish(relayError(4001, '中转重传缓存已满'), 4001);
      return false;
    }
  }

  close(): void | Promise<boolean> {
    this.finish(undefined, 1000, true);
    return this.closing;
  }

  private readonly pageHide = () => this.close();

  private startAttempt(): void {
    if (this.closed || !this.checkTimeout()) return;
    const generation = ++this.generation;
    const current = () => !this.closed && this.generation === generation;
    const now = performance.now();
    this.attemptAt = now;
    let greeting = this.session?.beginAttempt(now);
    try {
      this.wire = this.connect(this.protocol, {
        open: protocol => {
          if (!current() || !this.checkTimeout()) return;
          const text = greeting;
          greeting = undefined;
          this.openPhysical(protocol, text);
        },
        message: data => {
          if (current() && this.checkTimeout()) this.receive(data);
        },
        activity: () => {
          if (current() && this.session && this.checkTimeout()) this.session.noteInboundActivity(performance.now());
        },
        close: (code, terminal, confirmed) => {
          greeting = undefined;
          if (current()) this.interrupt(code, terminal, confirmed);
        },
      });
    } catch {
      this.interrupt(1006);
    }
  }

  private openPhysical(selected: RelayWireProtocol, greeting?: string): void {
    if (selected !== this.protocol) {
      // A verified, successful upgrade with no selection is the only fallback signal.
      if (selected === 'legacy' && this.preference === 'auto' && !this.connected && this.session?.snapshot.attempt === 1) {
        this.retireWire(1000);
        this.session.close();
        this.session = undefined;
        this.protocol = 'legacy';
        this.startAttempt();
      } else {
        this.finish(relayError(4001, '中转服务器未协商所选协议'), 4001);
      }
      return;
    }
    if (selected === 'resume') {
      if (greeting) this.transmit(greeting);
      else this.finish(relayError(4001, '中转协议握手顺序无效'), 4001);
    } else {
      clearInterval(this.watchdog);
      this.ready();
    }
  }

  private receive(data: Uint8Array | string): void {
    try {
      if (typeof data !== 'string' && data.byteLength > RELAY_MAX_MESSAGE_BYTES) throw new Error();
      const session = this.session;
      if (!session) {
        if (typeof data !== 'string' && this.connected && this.retain(data.slice())) return;
        throw new Error();
      }
      const now = performance.now();
      if (typeof data !== 'string') {
        const ack = session.receiveBinary(data, now, payload => this.retain(payload));
        this.lastInputAt = now;
        this.transmit(ack.text);
        return;
      }
      const control = session.receiveText(data, now);
      if (control.type === 'pong') {
        if (this.transmit(control.text) && this.phase === 'recovering') this.firstRecoveryPingAt ??= now;
        return;
      }
      if (control.type !== 'ready') return;
      for (const frame of control.frames) {
        if (!this.transmit(frame)) return;
        session.markOffered(frame);
      }
      session.replayQueued(performance.now());
      if (control.resumed) this.setState('recovering');
      else this.ready();
    } catch {
      this.finish(relayError(4001, '中转协议数据无效或接收队列已满'), 4001);
    }
  }

  private retain(bytes: Uint8Array<ArrayBuffer>): boolean {
    if (this.input.length >= RESUME_LIMITS.pendingFrames || bytes.byteLength > RELAY_MAX_MESSAGE_BYTES - this.inputBytes) return false;
    this.input.push(bytes);
    this.inputBytes += bytes.byteLength;
    if (!this.drainScheduled) {
      this.drainScheduled = true;
      queueMicrotask(() => {
        this.drainScheduled = false;
        if (!this.closed) this.drain();
      });
    }
    return true;
  }

  private drain(final = false): void {
    const receive = this.onMessage;
    if (!receive) return;
    const batch = this.input.splice(0);
    this.inputBytes = 0;
    try {
      for (const bytes of batch) {
        if (this.closed && !final) break;
        receive.call(this, bytes.buffer);
      }
    } catch {
      this.finish(relayError(4001, '中转数据交付失败'), 4001);
    }
  }

  private transmit(data: Uint8Array | string): boolean {
    try {
      if (this.wire?.send(data)) return true;
    } catch { /* The unacknowledged bytes stay in the logical queue. */ }
    this.interrupt(1006);
    return false;
  }

  private interrupt(code: number, terminal = false, confirmed?: boolean): void {
    if (!this.session || !this.connected || terminal || terminalCodes.has(code)) {
      const message = this.recoveryAt === null ? '中转连接已关闭' : '连接恢复失败，请重新连接游戏服务器。';
      this.finish(relayError(code, message), code === 4001 ? 4001 : 1000, false, confirmed);
      return;
    }
    const now = performance.now();
    this.retireWire(4000);
    this.firstRecoveryPingAt = null;
    this.session.interrupt(now);
    if (this.recoveryAt === null) {
      this.recoveryAt = now;
      this.recoveryCount++;
    }
    if (this.phase !== 'reconnecting') this.setState('reconnecting');
    if (!this.closed) this.retry = setTimeout(() => this.startAttempt(), RESUME_LIMITS.retryIntervalMs);
  }

  private checkTimeout(): boolean {
    const now = performance.now();
    const timeout = this.session?.timeout(now);
    if (timeout === 'resume-expired') {
      this.finish(relayError(1006, '连接恢复失败，请重新连接游戏服务器。'));
      return false;
    }
    if (timeout || (!this.session && !this.connected && this.wire && now - this.attemptAt >= RESUME_LIMITS.initialHandshakeMs)) {
      this.interrupt(1006);
      return false;
    }
    return true;
  }

  private tick(): void {
    if (this.closed || !this.checkTimeout()) return;
    this.drain();
    if (!this.closed && this.session && this.phase === 'recovering' && this.firstRecoveryPingAt !== null
      && this.input.length === 0) {
      const now = performance.now();
      if (now - Math.max(this.firstRecoveryPingAt, this.lastInputAt) >= RESUME_LIMITS.recoveryQuietMs && this.checkTimeout()) {
        this.session.finishRecovery(now);
        this.ready();
      }
    }
  }

  private ready(): void {
    const first = !this.connected;
    const generation = this.generation;
    const recoveredFrom = this.recoveryAt;
    this.recoveryAt = null;
    this.connected = true;
    this.phase = 'connected';
    if (first) this.notify(() => this.onComplete?.(true));
    if (!this.closed && this.generation === generation) this.setState('connected', recoveredFrom);
  }

  private setState(phase: NetworkSocketState['phase'], recoveryAt = this.recoveryAt): void {
    this.phase = phase;
    const info = this.session?.snapshot;
    const recoveryMs = recoveryAt === null ? undefined : Math.round(performance.now() - recoveryAt);
    this.notify(() => this.onState?.({
      phase, protocol: this.protocol, recoveryCount: this.recoveryCount, recoveryMs,
      pendingFrames: info?.pendingFrames, pendingBytes: info?.pendingBytes,
    }));
  }

  private retireWire(code: number, waitForPeer = false): void | Promise<boolean> {
    ++this.generation;
    const wire = this.wire;
    this.wire = undefined;
    try { return wire?.close(code, waitForPeer); } catch { /* This generation is already detached. */ }
  }

  private finish(error?: Error & { code: number }, wireCode = 1000, cancelled = false, confirmed?: boolean): void {
    if (this.closed) return;
    this.closed = true;
    const opened = this.connected;
    this.connected = false;
    clearInterval(this.watchdog);
    clearTimeout(this.retry);
    globalThis.removeEventListener?.('pagehide', this.pageHide);
    const resumable = opened && this.protocol === 'resume';
    const waitForPeer = cancelled && resumable && (this.phase === 'connected' || this.phase === 'recovering');
    const closing = this.retireWire(wireCode, waitForPeer);
    if (resumable) this.closing = closing ?? Promise.resolve(confirmed === true);
    this.session?.close();
    if (!cancelled) this.drain(true);
    this.input.length = 0;
    this.inputBytes = 0;
    this.setState('closed');
    if (opened) this.notify(() => this.onClose?.(error));
    else if (!cancelled) this.notify(() => this.onComplete?.(false));
  }

  private notify(callback: () => void): void {
    try { callback(); } catch { globalThis.reportError?.(new Error('中转连接回调失败')); }
  }
}
