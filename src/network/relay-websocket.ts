import type { makeTLSClient } from '@reclaimprotocol/tls';
import { officialWebHeaders, openEncryptedHttpStreams } from '../resources/direct-http-resource';
import { RELAY_RESUME_PROTOCOL, RESUME_LIMITS, type RelayProtocol } from './relay-resume-protocol.mjs';
import {
  RELAY_CLOSE_WAIT_MS, RELAY_MAX_MESSAGE_BYTES, RELAY_WRITE_BUFFER_BYTES, RelaySessionSocket,
  type RelayPhysical, type RelayPhysicalEvents, type RelayWireProtocol,
} from './relay-session-socket';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_OPEN_TIMEOUT_MS = 8_000;
const MAX_HANDSHAKE_BYTES = 16 * 1024;
const MAX_QUEUE_FRAMES = 2 * RESUME_LIMITS.pendingFrames;

export interface RelaySocketOptions {
  TCPSocket?: DirectTcpConstructor;
  userAgent?: string;
  openTimeoutMs?: number;
  relayProtocol?: RelayProtocol;
  /** Test seam; production uses the bundled browser WebCrypto TLS client. */
  tlsClientFactory?: typeof makeTLSClient;
}

type Reader = ReadableStreamDefaultReader<Uint8Array>;
type Writer = WritableStreamDefaultWriter<Uint8Array>;

class RelayWireError extends Error {
  constructor(readonly code = 1002) { super('Invalid relay WebSocket input'); }
}

function join(parts: readonly Uint8Array[], length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

/** Client frames are always masked (RFC 6455 5.3). */
export function encodeFrame(opcode: number, payload: Uint8Array): Uint8Array {
  const length = payload.byteLength;
  const extended = length < 126 ? 0 : length <= 0xffff ? 2 : 8;
  const frame = new Uint8Array(2 + extended + 4 + length);
  const view = new DataView(frame.buffer);
  frame[0] = 0x80 | opcode;
  frame[1] = 0x80 | (extended === 0 ? length : extended === 2 ? 126 : 127);
  if (extended === 2) view.setUint16(2, length);
  else if (extended === 8) view.setBigUint64(2, BigInt(length));
  const maskOffset = 2 + extended;
  const mask = crypto.getRandomValues(frame.subarray(maskOffset, maskOffset + 4));
  for (let index = 0; index < length; index++) frame[maskOffset + 4 + index] = payload[index]! ^ mask[index & 3]!;
  return frame;
}

function utf8(payload: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload); }
  catch { throw new RelayWireError(1007); }
}

class FrameReader {
  constructor(private readonly reader: Reader, private buffered: Uint8Array) {}

  private async bytes(count: number): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = new Uint8Array(count);
    let offset = 0;
    while (offset < count) {
      if (!this.buffered.byteLength) {
        const chunk = await this.reader.read();
        if (chunk.done) throw new Error('Relay ended');
        this.buffered = chunk.value;
      }
      const size = Math.min(count - offset, this.buffered.byteLength);
      bytes.set(this.buffered.subarray(0, size), offset);
      this.buffered = this.buffered.subarray(size);
      offset += size;
    }
    return bytes;
  }

  async frame() {
    const header = await this.bytes(2);
    const first = header[0]!, second = header[1]!;
    const opcode = first & 0x0f;
    const fin = (first & 0x80) !== 0;
    let length = second & 0x7f;
    if ((first & 0x70) || (second & 0x80) || ![0, 1, 2, 8, 9, 10].includes(opcode)
      || (opcode >= 8 && (!fin || length > 125))) throw new RelayWireError();
    if (length === 126) {
      length = new DataView((await this.bytes(2)).buffer).getUint16(0);
      if (length < 126) throw new RelayWireError();
    } else if (length === 127) {
      const size = new DataView((await this.bytes(8)).buffer).getBigUint64(0);
      if (size <= 0xffffn || (size >> 63n)) throw new RelayWireError();
      if (size > BigInt(RELAY_MAX_MESSAGE_BYTES)) throw new RelayWireError(1009);
      length = Number(size);
    }
    return { opcode, fin, payload: await this.bytes(length) };
  }
}

async function upgrade(reader: Reader, writer: Writer, url: URL, protocol: RelayWireProtocol, userAgent?: string) {
  const key = base64(crypto.getRandomValues(new Uint8Array(16)));
  const headers = [
    'GET ' + url.pathname + ' HTTP/1.1',
    'Host: ' + url.host,
    'Upgrade: websocket',
    'Connection: Upgrade',
    'Sec-WebSocket-Key: ' + key,
    'Sec-WebSocket-Version: 13',
    ...officialWebHeaders(userAgent),
  ];
  if (protocol === 'resume') headers.push('Sec-WebSocket-Protocol: ' + RELAY_RESUME_PROTOCOL);
  await writer.write(new TextEncoder().encode(headers.join('\r\n') + '\r\n\r\n'));
  let bytes: Uint8Array = new Uint8Array(0);
  const decoder = new TextDecoder('latin1');
  let end = -1;
  while (end < 0) {
    const next = await reader.read();
    if (next.done) throw new Error('Relay ended during upgrade');
    if (next.value.byteLength > RELAY_MAX_MESSAGE_BYTES + MAX_HANDSHAKE_BYTES - bytes.byteLength) throw new RelayWireError(4001);
    bytes = join([bytes, next.value], bytes.byteLength + next.value.byteLength);
    end = decoder.decode(bytes.subarray(0, MAX_HANDSHAKE_BYTES)).indexOf('\r\n\r\n');
    if (end < 0 && bytes.byteLength >= MAX_HANDSHAKE_BYTES) throw new RelayWireError(4001);
  }
  const [status = '', ...lines] = decoder.decode(bytes.subarray(0, end)).split('\r\n');
  if (!/^HTTP\/1\.1 101(?: |$)/.test(status)) throw new RelayWireError(4001);
  const fields = new Headers();
  for (const line of lines) {
    const header = /^([!#$%&'*+.^_\x60a-z|~0-9-]+):([\t\x20-\x7e]*)$/i.exec(line);
    if (!header) throw new RelayWireError(4001);
    fields.append(header[1]!, header[2]!);
  }
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(key + WS_GUID));
  const connection = fields.get('connection')?.toLowerCase().split(',').map(value => value.trim());
  if (fields.get('sec-websocket-accept') !== base64(new Uint8Array(digest))
    || fields.get('upgrade')?.toLowerCase() !== 'websocket' || !connection?.includes('upgrade')
    || fields.has('sec-websocket-extensions')) throw new RelayWireError(4001);
  const selection = fields.get('sec-websocket-protocol');
  let selected: RelayWireProtocol = 'legacy';
  if (selection !== null) {
    if (protocol !== 'resume' || selection !== RELAY_RESUME_PROTOCOL) throw new RelayWireError(4001);
    selected = 'resume';
  }
  return { selected, reader: new FrameReader(reader, bytes.subarray(end + 4)) };
}

function closeStatus(payload: Uint8Array): number {
  if (payload.byteLength === 0) return 1005;
  if (payload.byteLength < 2) throw new RelayWireError();
  const code = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(0);
  if (!(code >= 3000 && code <= 4999) && !(code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code))) {
    throw new RelayWireError();
  }
  utf8(payload.subarray(2));
  return code;
}

class IwaRelayPhysical implements RelayPhysical {
  private readonly native: DirectTcpConnection;
  private readonly abort = new AbortController();
  private reader?: Reader;
  private writer?: Writer;
  private releaseTls?: () => Promise<boolean>;
  private opened = false;
  private closed = false;
  private finishClose?: (confirmed: boolean) => void;
  private closing?: Promise<boolean>;
  private releasePromise?: Promise<boolean>;
  private closeWaitTimer?: ReturnType<typeof setTimeout>;
  private closeFrameWritten = false;
  private peerCloseCode?: number;
  private closeResult = false;
  private timer?: ReturnType<typeof setTimeout>;
  private queuedBytes = 0;
  private queuedFrames = 0;
  private writeTail = Promise.resolve();

  constructor(url: URL, options: RelaySocketOptions, protocol: RelayWireProtocol, private readonly events: RelayPhysicalEvents) {
    const Socket = options.TCPSocket ?? globalThis.TCPSocket;
    if (!Socket) throw new Error('Direct TCP 不受当前环境支持');
    this.native = new Socket(url.hostname, Number(url.port || 443), { noDelay: true, keepAliveDelay: 60_000 });
    const onSocketEnd = () => {
      // After upgrade, the TLS reader drains already-buffered frames before EOF.
      if (!this.opened) this.stop(1006);
    };
    void this.native.closed.then(onSocketEnd, onSocketEnd);
    const timeout = Math.max(1, options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS);
    this.timer = setTimeout(() => this.stop(1006), timeout);
    void this.start(url, options, protocol, timeout);
  }

  canSend(bytes: number): boolean {
    return this.opened && !this.closed && !this.finishClose && this.queuedFrames < MAX_QUEUE_FRAMES
      && bytes + 14 <= RELAY_WRITE_BUFFER_BYTES - this.queuedBytes;
  }

  send(data: Uint8Array | string): boolean {
    const text = typeof data === 'string';
    return this.writeFrame(text ? 1 : 2, text ? new TextEncoder().encode(data) : data);
  }

  close(code: number, waitForPeer = false): void | Promise<boolean> {
    if (this.closed) return this.closing ?? Promise.resolve(this.closeResult);
    const writer = this.writer;
    if (waitForPeer && this.opened && !this.closed && writer) {
      if (this.closing) return this.closing;
      this.closing = new Promise<boolean>(resolve => {
        this.finishClose = confirmed => {
          clearTimeout(this.closeWaitTimer);
          this.closeWaitTimer = undefined;
          resolve(confirmed);
        };
        this.closeWaitTimer = setTimeout(() => this.finishLocalClose(false), RELAY_CLOSE_WAIT_MS);
        const frame = encodeFrame(8, Uint8Array.of(code >> 8, code & 0xff));
        // Flush the ACK for the final game packet before the Close frame.
        void this.writeTail.then(() => {
          if (!this.closed) return writer.write(frame);
        }).then(() => {
          this.closeFrameWritten = true;
          if (this.peerCloseCode !== undefined) this.finishLocalClose(this.peerCloseCode === 1000);
        }).catch(() => this.finishLocalClose(false));
      });
      return this.closing;
    }
    this.stop(code, false, undefined, true);
    return this.closing;
  }

  private writeFrame(opcode: number, payload: Uint8Array): boolean {
    if (!this.canSend(payload.byteLength)) return false;
    const frame = encodeFrame(opcode, payload);
    this.queuedBytes += frame.byteLength;
    this.queuedFrames++;
    this.writeTail = this.writeTail.then(async () => {
      if (!this.closed) await this.writer?.write(frame);
    }).catch(() => this.stop(1006)).finally(() => {
      this.queuedBytes -= frame.byteLength;
      this.queuedFrames--;
    });
    return true;
  }

  private async start(url: URL, options: RelaySocketOptions, protocol: RelayWireProtocol, timeoutMs: number): Promise<void> {
    try {
      const tcp = await this.native.opened;
      if (this.closed) {
        void tcp.readable.cancel().catch(() => undefined);
        void tcp.writable.abort().catch(() => undefined);
        // TCPSocket.close() can reject while the socket is still opening.
        if (!(await this.release())) await this.native.close();
        return;
      }
      const tls = await openEncryptedHttpStreams(this.native, tcp, url.hostname, {
        timeoutMs,
        signal: this.abort.signal,
        tlsClientFactory: options.tlsClientFactory,
        verifyServerCertificate: true,
        maxBufferedBytes: RELAY_MAX_MESSAGE_BYTES,
      });
      if (this.closed) { void tls.release?.(); return; }
      this.releaseTls = tls.release;
      this.reader = tls.readable.getReader();
      this.writer = tls.writable.getWriter();
      const upgraded = await upgrade(this.reader, this.writer, url, protocol, options.userAgent);
      if (this.closed) return;
      clearTimeout(this.timer);
      this.opened = true;
      this.events.open(upgraded.selected);
      await this.read(upgraded.reader);
    } catch (error) {
      this.stop(error instanceof RelayWireError ? error.code : 1006, error instanceof RelayWireError);
    }
  }

  private async read(reader: FrameReader): Promise<void> {
    const fragments: Uint8Array[] = [];
    let fragmentedOpcode = 0;
    let length = 0;
    while (!this.closed) {
      const { opcode, fin, payload } = await reader.frame();
      if (this.closed) return;
      if (opcode === 8) {
        const code = closeStatus(payload);
        if (this.finishClose) {
          this.peerCloseCode = code;
          if (this.closeFrameWritten) this.finishLocalClose(code === 1000);
        } else this.stop(code, false, payload);
        return;
      }
      if (this.finishClose) continue;
      if (opcode === 9) {
        this.events.activity?.();
        if (!this.writeFrame(10, payload)) this.stop(1006);
        continue;
      }
      if (opcode === 10) {
        this.events.activity?.();
        continue;
      }
      if ((opcode === 0) !== (fragmentedOpcode !== 0)) throw new RelayWireError();
      const messageOpcode = opcode || fragmentedOpcode;
      length += payload.byteLength;
      if (length > RELAY_MAX_MESSAGE_BYTES || fragments.length >= RESUME_LIMITS.pendingFrames) throw new RelayWireError(1009);
      if (!fin) {
        fragmentedOpcode = messageOpcode;
        fragments.push(payload);
        continue;
      }
      const message = fragments.length ? join([...fragments, payload], length) : payload;
      fragments.length = 0;
      fragmentedOpcode = length = 0;
      this.events.message(messageOpcode === 1 ? utf8(message) : message);
    }
  }

  private stop(code: number, terminal = false, response?: Uint8Array, local = false): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    if (this.finishClose) {
      this.finishLocalClose(false);
      return;
    }
    const writer = this.writer;
    if (this.opened && writer && (response !== undefined || code !== 1006)) {
      const payload = response ?? Uint8Array.of(code >> 8, code & 0xff);
      this.closing = this.finishPeerClose(writer, code, terminal, payload, local);
      return;
    }
    this.abort.abort();
    void this.release();
    if (!local) this.events.close(code, terminal);
  }

  private finishLocalClose(confirmed: boolean): void {
    const finish = this.finishClose;
    if (!finish) return;
    this.finishClose = undefined;
    this.closed = true;
    clearTimeout(this.closeWaitTimer);
    this.closeWaitTimer = undefined;
    clearTimeout(this.timer);
    this.abort.abort();
    void this.release().then(released => {
      this.closeResult = confirmed && released;
      finish(this.closeResult);
    });
  }

  private finishPeerClose(
    writer: Writer,
    code: number,
    terminal: boolean,
    response: Uint8Array,
    local: boolean,
  ): Promise<boolean> {
    let resolve!: (confirmed: boolean) => void;
    const finished = new Promise<boolean>(done => { resolve = done; });
    let settled = false;
    const finish = (written: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(this.closeWaitTimer);
      this.closeWaitTimer = undefined;
      this.abort.abort();
      void this.release().then(released => {
        this.closeResult = written && released && code === 1000;
        if (!local) this.events.close(code, terminal, this.closeResult);
        resolve(this.closeResult);
      });
    };
    this.closeWaitTimer = setTimeout(() => finish(false), RELAY_CLOSE_WAIT_MS);
    void this.writeTail.then(() => writer.write(encodeFrame(8, response)))
      .then(() => finish(true), () => finish(false));
    return finished;
  }

  private release(): Promise<boolean> {
    if (this.releasePromise) return this.releasePromise;
    const reader = this.reader;
    const writer = this.writer;
    this.reader = this.writer = undefined;
    const cancelReader = reader ? reader.cancel().then(() => true, () => false) : Promise.resolve(true);
    const abortWriter = writer ? writer.abort().then(() => true, () => false) : Promise.resolve(true);
    const closeNative = this.releaseTls
      ? this.releaseTls()
      : this.native.close().then(() => true, () => false);
    const releasing = Promise.all([cancelReader, abortWriter, closeNative])
      .then(results => results.every(Boolean), () => false);
    this.releasePromise = new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), RELAY_CLOSE_WAIT_MS);
      void releasing.then(confirmed => {
        clearTimeout(timer);
        resolve(confirmed);
      });
    });
    return this.releasePromise;
  }
}

export function createRelaySocket(value: string, options: RelaySocketOptions = {}): RelaySessionSocket {
  const url = new URL(value);
  if (url.protocol !== 'wss:' || !(url.hostname === 'lastro.cn' || url.hostname.endsWith('.lastro.cn'))
    || url.port || url.username || url.password || url.search || url.hash) {
    throw new Error('中转连接必须使用官方 WSS');
  }
  return new RelaySessionSocket((protocol, events) => new IwaRelayPhysical(url, options, protocol, events), options.relayProtocol);
}
