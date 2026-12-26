import type { makeTLSClient } from '@reclaimprotocol/tls';
import { officialWebHeaders, openEncryptedHttpStreams } from '../resources/direct-http-resource';
import { RELAY_RESUME_PROTOCOL, RESUME_LIMITS, type RelayProtocol } from './relay-resume-protocol.mjs';
import {
  RELAY_MAX_MESSAGE_BYTES, RELAY_WRITE_BUFFER_BYTES, RelaySessionSocket,
  type RelayPhysical, type RelayPhysicalEvents, type RelayWireProtocol,
} from './relay-session-socket';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_OPEN_TIMEOUT_MS = 8_000;
const CLOSE_WAIT_MS = 1_000;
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

/** A failed upgrade says nothing about the session: like in a browser, a redial may still resume it. */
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
    if (next.value.byteLength > RELAY_MAX_MESSAGE_BYTES + MAX_HANDSHAKE_BYTES - bytes.byteLength) throw new Error('Invalid relay upgrade');
    bytes = join([bytes, next.value], bytes.byteLength + next.value.byteLength);
    end = decoder.decode(bytes.subarray(0, MAX_HANDSHAKE_BYTES)).indexOf('\r\n\r\n');
    if (end < 0 && bytes.byteLength >= MAX_HANDSHAKE_BYTES) throw new Error('Invalid relay upgrade');
  }
  const [status = '', ...lines] = decoder.decode(bytes.subarray(0, end)).split('\r\n');
  if (!/^HTTP\/1\.1 101(?: |$)/.test(status)) throw new Error('Relay refused the upgrade');
  const fields = new Headers();
  for (const line of lines) {
    const header = /^([!#$%&'*+.^_\x60a-z|~0-9-]+):([\t\x20-\x7e]*)$/i.exec(line);
    if (!header) throw new Error('Invalid relay upgrade');
    fields.append(header[1]!, header[2]!);
  }
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(key + WS_GUID));
  const connection = fields.get('connection')?.toLowerCase().split(',').map(value => value.trim());
  if (fields.get('sec-websocket-accept') !== base64(new Uint8Array(digest))
    || fields.get('upgrade')?.toLowerCase() !== 'websocket' || !connection?.includes('upgrade')
    || fields.has('sec-websocket-extensions')) throw new Error('Invalid relay upgrade');
  const selection = fields.get('sec-websocket-protocol');
  let selected: RelayWireProtocol = 'legacy';
  if (selection !== null) {
    if (protocol !== 'resume' || selection !== RELAY_RESUME_PROTOCOL) throw new Error('Invalid relay upgrade');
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
  private timer?: ReturnType<typeof setTimeout>;
  private queuedBytes = 0;
  private queuedFrames = 0;
  private writeTail = Promise.resolve();
  private readonly reading: Promise<void>;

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
    this.reading = this.start(url, options, protocol, timeout);
  }

  canSend(bytes: number): boolean {
    return this.opened && !this.closed && this.queuedFrames < MAX_QUEUE_FRAMES
      && bytes + 14 <= RELAY_WRITE_BUFFER_BYTES - this.queuedBytes;
  }

  send(data: Uint8Array | string): boolean {
    const text = typeof data === 'string';
    return this.writeFrame(text ? 1 : 2, text ? new TextEncoder().encode(data) : data);
  }

  close(code: number): void {
    this.stop(code, false, undefined, true);
  }

  private writeFrame(opcode: number, payload: Uint8Array): boolean {
    if (!this.canSend(payload.byteLength)) return false;
    const frame = encodeFrame(opcode, payload);
    this.queuedBytes += frame.byteLength;
    this.queuedFrames++;
    // Frames accepted before a close, such as the final ACK, still go out ahead of Close.
    this.writeTail = this.writeTail.then(() => this.writer?.write(frame)).catch(() => this.stop(1006)).finally(() => {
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
        // The close() in shutdown() can reject while the socket is still opening.
        await this.native.close();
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
    for (;;) {
      const { opcode, fin, payload } = await reader.frame();
      if (opcode === 8) {
        this.stop(closeStatus(payload), false, payload);
        return;
      }
      // Drain until the peer answers our Close; unread bytes would reset the TCP connection.
      if (this.closed) continue;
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
    const payload = response ?? (code === 1006 ? undefined : Uint8Array.of(code >> 8, code & 0xff));
    void this.shutdown(this.opened ? payload : undefined, local);
    if (!local) this.events.close(code, terminal);
  }

  /** Runs detached from the game: flush queued frames, exchange Close, then free the TCP socket. */
  private async shutdown(payload: Uint8Array | undefined, waitForPeer: boolean): Promise<void> {
    if (payload) {
      const frame = encodeFrame(8, payload);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, CLOSE_WAIT_MS); });
      const exchange = this.writeTail.then(() => this.writer?.write(frame))
        .then(() => (waitForPeer ? this.reading : undefined), () => undefined);
      await Promise.race([exchange, limit]);
      clearTimeout(timer);
    }
    this.abort.abort();
    const { reader, writer } = this;
    this.reader = this.writer = undefined;
    void reader?.cancel().catch(() => undefined);
    void writer?.abort().catch(() => undefined);
    if (this.releaseTls) void this.releaseTls();
    else void this.native.close().catch(() => undefined);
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
