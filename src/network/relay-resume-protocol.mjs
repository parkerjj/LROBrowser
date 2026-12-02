// Transport-independent wire state for the official resumable relay.
export const RELAY_RESUME_PROTOCOL = 'wsproxy.resume.v1';
export const RESUME_LIMITS = Object.freeze({
  initialHandshakeMs: 15_000,
  resumeHandshakeMs: 5_000,
  inboundIdleMs: 15_000,
  retryIntervalMs: 1_000,
  resumeWindowMs: 65_000,
  recoveryQuietMs: 250,
  pendingBytes: 1_048_576,
  pendingFrames: 4_096,
  maxSequence: 0xffff_ffff,
  controlChars: 4_096,
});

const receivePhases = ['replaying', 'recovering', 'ready'];

export class RelayProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RelayProtocolError';
  }
}

export function normalizeRelayProtocol(value) {
  return value === 'legacy' || value === 'resume' ? value : 'auto';
}

export class ResumableRelaySession {
  #token;
  #phase = 'new';
  #opened = false;
  #attempt = 0;
  #sent = 0;
  #offered = 0;
  #received = 0;
  #acknowledged = 0;
  #pending = [];
  #pendingBytes = 0;
  #deadline = null;
  #handshakeAt = 0;
  #lastInbound = 0;
  constructor(token) {
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw new RelayProtocolError('Invalid relay session token');
    this.#token = token;
  }
  get snapshot() {
    return {
      phase: this.#phase, opened: this.#opened, attempt: this.#attempt,
      sent: this.#sent, received: this.#received, acknowledged: this.#acknowledged,
      pendingFrames: this.#pending.length, pendingBytes: this.#pendingBytes, deadline: this.#deadline,
    };
  }
  canEnqueue(payloadBytes = 1, duringRecovery = false) {
    const writable = this.#phase === 'ready' || (duringRecovery && this.#opened && this.#deadline !== null);
    return writable && payloadBytes > 0
      && payloadBytes + 4 <= RESUME_LIMITS.pendingBytes - this.#pendingBytes
      && this.#pending.length < RESUME_LIMITS.pendingFrames && this.#sent < RESUME_LIMITS.maxSequence;
  }
  // Count each physical attempt before opening the transport. Send the returned
  // control only after the subprotocol is confirmed; use a monotonic clock.
  beginAttempt(now) {
    if (this.#phase !== 'new' && this.#phase !== 'waiting') throw new RelayProtocolError('Unexpected relay attempt');
    if (this.#deadline !== null && now >= this.#deadline) throw new RelayProtocolError('Relay recovery expired');
    if (this.#attempt === Number.MAX_SAFE_INTEGER) throw new RelayProtocolError('Relay attempts exhausted');
    this.#attempt++;
    this.#phase = 'handshake';
    this.#handshakeAt = this.#lastInbound = now;
    return JSON.stringify({ type: this.#opened ? 'resume' : 'open', token: this.#token, attempt: this.#attempt, ack: this.#received });
  }
  interrupt(now) {
    if (!this.#opened || (this.#phase !== 'handshake' && !receivePhases.includes(this.#phase))) throw new RelayProtocolError('Relay session cannot be resumed');
    this.#deadline ??= now + RESUME_LIMITS.resumeWindowMs;
    this.#phase = 'waiting';
  }
  timeout(now) {
    if (this.#deadline !== null && now >= this.#deadline) return 'resume-expired';
    if (this.#phase === 'handshake' && now - this.#handshakeAt >= (this.#opened ? RESUME_LIMITS.resumeHandshakeMs : RESUME_LIMITS.initialHandshakeMs)) return 'handshake-timeout';
    if (receivePhases.includes(this.#phase) && now - this.#lastInbound >= RESUME_LIMITS.inboundIdleMs) return 'idle-timeout';
    return null;
  }
  #acknowledge(ack) {
    if (!Number.isInteger(ack) || ack < this.#acknowledged || ack > this.#offered) throw new RelayProtocolError('Invalid relay ACK');
    const count = ack - this.#acknowledged;
    for (let i = 0; i < count; i++) this.#pendingBytes -= this.#pending[i].byteLength;
    this.#pending.splice(0, count);
    this.#acknowledged = ack;
  }
  // Transport must send replay frames in order before calling replayQueued.
  receiveText(text, now) {
    if (this.#phase !== 'handshake' && !receivePhases.includes(this.#phase)) throw new RelayProtocolError('Unexpected relay message');
    if (typeof text !== 'string' || text.length > RESUME_LIMITS.controlChars) throw new RelayProtocolError('Invalid relay control size');
    let control;
    try { control = JSON.parse(text); } catch { throw new RelayProtocolError('Invalid relay control JSON'); }
    if (!control || typeof control !== 'object' || Array.isArray(control)) throw new RelayProtocolError('Invalid relay control');
    if (control.type === 'ping') {
      if (Object.keys(control).length !== 1) throw new RelayProtocolError('Invalid relay control');
      this.#lastInbound = now;
      return { type: 'pong', text: '{"type":"pong"}' };
    }
    if (control.type === 'ready' && this.#phase === 'handshake') {
      if (Object.keys(control).length !== 2 || !Object.hasOwn(control, 'ack')) throw new RelayProtocolError('Invalid relay control');
      this.#acknowledge(control.ack);
      this.#phase = 'replaying';
      this.#lastInbound = now;
      return { type: 'ready', resumed: this.#opened, frames: this.#pending.map(frame => frame.slice()) };
    }
    if (control.type === 'ack' && receivePhases.includes(this.#phase)) {
      if (Object.keys(control).length !== 2 || !Object.hasOwn(control, 'ack')) throw new RelayProtocolError('Invalid relay control');
      this.#acknowledge(control.ack);
      this.#lastInbound = now;
      return { type: 'ack' };
    }
    throw new RelayProtocolError('Unexpected relay control');
  }
  replayQueued(now) {
    if (this.#phase !== 'replaying') throw new RelayProtocolError('Unexpected replay completion');
    if (this.#deadline !== null && now >= this.#deadline) throw new RelayProtocolError('Relay recovery expired');
    this.#phase = this.#opened ? 'recovering' : 'ready';
    this.#opened = true;
  }
  noteInboundActivity(now) {
    if (receivePhases.includes(this.#phase)) this.#lastInbound = now;
  }
  finishRecovery(now) {
    if (this.#phase !== 'recovering') throw new RelayProtocolError('Unexpected recovery completion');
    if (this.#deadline !== null && now >= this.#deadline) throw new RelayProtocolError('Relay recovery expired');
    this.#phase = 'ready';
    this.#deadline = null;
  }
  // Accept new RO bytes only while ready. Gate producers before packet encryption.
  enqueue(payload, duringRecovery = false) {
    if (!(payload instanceof Uint8Array) || payload.byteLength === 0) throw new RelayProtocolError('Invalid relay payload');
    const size = payload.byteLength + 4;
    if (!this.canEnqueue(payload.byteLength, duringRecovery)) throw new RelayProtocolError('Relay cannot retain new data');
    const frame = new Uint8Array(size);
    new DataView(frame.buffer).setUint32(0, this.#sent + 1, false);
    frame.set(payload, 4);
    this.#pending.push(frame);
    this.#pendingBytes += size;
    this.#sent++;
    return frame.slice();
  }
  // Only an outbound prefix that reached a physical writer may be acknowledged.
  markOffered(frame) {
    const sequence = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0, false);
    if (sequence === 0 || sequence > this.#sent || sequence > this.#offered + 1) throw new RelayProtocolError('Invalid relay send sequence');
    this.#offered = Math.max(this.#offered, sequence);
  }
  // retain must synchronously retain an owned payload in the ordered input queue.
  // Never send the returned ACK if retain throws or returns false.
  receiveBinary(frame, now, retain) {
    if (!receivePhases.includes(this.#phase) || !(frame instanceof Uint8Array) || frame.byteLength <= 4) throw new RelayProtocolError('Invalid relay binary frame');
    const sequence = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0, false);
    if (sequence === 0 || sequence > this.#received + 1) throw new RelayProtocolError('Invalid relay packet sequence');
    const duplicate = sequence <= this.#received;
    if (!duplicate) {
      if (retain(frame.slice(4)) !== true) throw new RelayProtocolError('Relay delivery not retained');
      this.#received = sequence;
    }
    this.#lastInbound = now;
    return { duplicate, text: JSON.stringify({ type: 'ack', ack: this.#received }) };
  }
  close() {
    this.#phase = 'closed';
    this.#token = '';
    this.#pending = [];
    this.#pendingBytes = 0;
    this.#deadline = null;
  }
}
