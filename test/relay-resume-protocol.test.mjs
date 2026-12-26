import { it } from 'vitest';
import { RelayProtocolError, ResumableRelaySession, RESUME_LIMITS, normalizeRelayProtocol } from '../src/network/relay-resume-protocol.mjs';

function protocolCases() {
  const token = '01'.repeat(32);
  const bytes = (...values) => Uint8Array.from(values);
  const eq = (actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Assertion failed: ' + JSON.stringify(actual) + ' != ' + JSON.stringify(expected));
  };
  const throws = (fn) => {
    try { fn(); } catch (error) { if (error instanceof RelayProtocolError) return; throw error; }
    throw new Error('Expected RelayProtocolError');
  };
  const newReady = () => {
    const s = new ResumableRelaySession(token);
    s.beginAttempt(0);
    s.receiveText('{"type":"ready","ack":0}', 1);
    s.replayQueued();
    return s;
  };
  const offer = (session, payload) => {
    const frame = session.enqueue(payload);
    session.markOffered(frame);
    return frame;
  };
  return [
    ['normalizes absent/unknown settings to new-first', () => {
      eq([normalizeRelayProtocol(), normalizeRelayProtocol('invalid'), normalizeRelayProtocol('legacy'), normalizeRelayProtocol('resume')], ['auto','auto','legacy','resume']);
    }],
    ['requires a valid token and ready before sending', () => {
      throws(() => new ResumableRelaySession('bad'));
      const s = new ResumableRelaySession(token);
      eq(JSON.parse(s.beginAttempt(0)), {type:'open',token,attempt:1,ack:0});
      throws(() => s.enqueue(bytes(1)));
      s.receiveText('{"type":"ready","ack":0}', 1);
      throws(() => s.enqueue(bytes(1)));
      s.replayQueued();
      eq(Array.from(s.enqueue(bytes(0x12,0x34))), [0,0,0,1,0x12,0x34]);
    }],
    ['copies outbound frame and maintains cumulative ACK', () => {
      const s = newReady();
      const f = offer(s, bytes(7));
      f[4] = 8;
      offer(s, bytes(9,10));
      eq(s.snapshot.pendingBytes, 11);
      s.receiveText('{"type":"ack","ack":1}', 2);
      s.receiveText('{"type":"ack","ack":1}', 3);
      eq(s.snapshot.pendingBytes, 6);
      throws(() => s.receiveText('{"type":"ack","ack":0}', 3));
      throws(() => s.receiveText('{"type":"ack","ack":3}', 3));
      eq(s.snapshot.acknowledged, 1);
      s.receiveText('{"type":"ack","ack":2}', 4);
      eq(s.snapshot.pendingBytes, 0);
    }],
    ['replays only outstanding original sequence numbers', () => {
      const s = newReady();
      offer(s, bytes(7)); const f = offer(s, bytes(8)); f[4] = 0;
      s.receiveBinary(bytes(0,0,0,1,42), 4, () => true);
      s.interrupt(10);
      throws(() => s.enqueue(bytes(9)));
      eq(JSON.parse(s.beginAttempt(1010)), {type:'resume',token,attempt:2,ack:1});
      const result = s.receiveText('{"type":"ready","ack":1}', 1011);
      eq(result.resumed, true);
      eq(result.frames.map(x => Array.from(x)), [[0,0,0,2,8]]);
      throws(() => s.enqueue(bytes(9)));
      s.replayQueued();
      eq(Array.from(s.enqueue(bytes(9))), [0,0,0,3,9]);
      eq(s.snapshot.deadline, null);
    }],
    ['handles duplicate incoming frames and rejects gaps', () => {
      const s = newReady(); let delivered = 0;
      const retain = () => { delivered++; return true; };
      eq(s.receiveBinary(bytes(0,0,0,1,7), 2, retain), {duplicate:false,text:'{"type":"ack","ack":1}'});
      eq(s.receiveBinary(bytes(0,0,0,1,7), 3, retain), {duplicate:true,text:'{"type":"ack","ack":1}'});
      eq(delivered,1);
      throws(() => s.receiveBinary(bytes(0,0,0,3,7),4,retain));
      throws(() => s.receiveBinary(bytes(0,0,0,0,7),4,retain));
      throws(() => s.receiveBinary(bytes(0,0,0,2),4,retain));
      eq(s.snapshot.received,1);
    }],
    ['does not acknowledge undelivered data', () => {
      const s = newReady();
      throws(() => s.receiveBinary(bytes(0,0,0,1,7),2,() => false));
      eq(s.snapshot.received,0);
      eq(s.receiveBinary(bytes(0,0,0,1,7),3,() => true).duplicate,false);
    }],
    ['respects subarray offsets and owns received payload', () => {
      const s = newReady(); const backing = bytes(99,0,0,0,1,42,99); let output;
      s.receiveBinary(backing.subarray(1,6),2,p => { output = p; return true; });
      backing[5] = 100;
      eq(Array.from(output),[42]);
    }],
    ['bounds retry deadline across multiple attempts', () => {
      const s = newReady(); s.interrupt(100);
      eq(s.snapshot.deadline,65100);
      s.beginAttempt(1100);
      eq(s.timeout(6100),'handshake-timeout');
      s.interrupt(6100);
      eq(s.snapshot.deadline,65100);
      eq(s.timeout(65100),'resume-expired');
      throws(() => s.beginAttempt(65100));
    }],
    ['checks first handshake and idle watchdog and app ping', () => {
      const s = new ResumableRelaySession(token);
      s.beginAttempt(0);
      eq(s.timeout(15000),'handshake-timeout');
      throws(() => s.interrupt(15000));
      const r = newReady();
      eq(r.receiveText('{"type":"ping"}',100),{type:'pong',text:'{"type":"pong"}'});
      eq(r.timeout(15099),null);
      eq(r.timeout(15100),'idle-timeout');
    }],
    ['rejects invalid controls without changing ACK state', () => {
      const s = newReady(); s.enqueue(bytes(1));
      for (const msg of ['null','[]','{','{"type":"ack","ack":0.5}','{"type":"ack","ack":"1"}',
        '{"type":"ack"}','{"type":"ready","ack":1}','{"type":"unknown"}',' '.repeat(4097)]) {
        throws(() => s.receiveText(msg,2));
      }
      eq(s.snapshot.pendingFrames,1);
    }],
    ['tolerates fields the relay may add to its controls', () => {
      const s = newReady();
      eq(s.receiveText('{"type":"ping","time":1}',2).type,'pong');
      eq(s.receiveText('{"type":"ack","ack":0,"time":1}',2).type,'ack');
    }],
    ['bounds pending bytes and count, permits exact limits', () => {
      const s = newReady(); offer(s, new Uint8Array(RESUME_LIMITS.pendingBytes - 4));
      throws(() => s.enqueue(bytes(1))); eq(s.snapshot.pendingBytes,RESUME_LIMITS.pendingBytes);
      s.receiveText('{"type":"ack","ack":1}',2);
      for (let i=0;i<RESUME_LIMITS.pendingFrames;i++) s.enqueue(bytes(1));
      throws(() => s.enqueue(bytes(1)));
      eq(s.snapshot.pendingFrames,RESUME_LIMITS.pendingFrames);
    }],
    ['close clears replay buffer and disallows late operations', () => {
      const s = newReady(); s.enqueue(bytes(1)); s.interrupt(2); s.close(); s.close();
      eq(s.snapshot.pendingBytes,0); eq(s.snapshot.deadline,null);
      throws(() => s.beginAttempt(4)); throws(() => s.enqueue(bytes(2)));
      throws(() => s.receiveText('{"type":"ready","ack":0}',4));
    }],
    ['logical sessions are independent', () => {
      const a = newReady(); const b = newReady(); a.enqueue(bytes(1));
      eq(b.snapshot.sent,0); eq(b.snapshot.pendingBytes,0);
    }],
    ['never drops queued bytes based on an ACK for a frame never offered', () => {
      const s = newReady();
      s.enqueue(bytes(3));
      throws(() => s.receiveText('{"type":"ack","ack":1}', 2));
      s.interrupt(3);
      s.beginAttempt(1003);
      throws(() => s.receiveText('{"type":"ready","ack":1}', 1004));
      eq(s.snapshot.pendingFrames, 1);
    }],
  ];
}

for (const [name, fn] of protocolCases()) it(name, fn);
