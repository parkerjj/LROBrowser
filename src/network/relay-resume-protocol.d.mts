export type RelayProtocol = 'auto' | 'resume' | 'legacy';
export type RelayPhase = 'new' | 'handshake' | 'replaying' | 'recovering' | 'ready' | 'waiting' | 'closed';
export const RELAY_RESUME_PROTOCOL: 'wsproxy.resume.v1';
export const RESUME_LIMITS: Readonly<{
  initialHandshakeMs: number; resumeHandshakeMs: number; inboundIdleMs: number;
  retryIntervalMs: number; resumeWindowMs: number; recoveryQuietMs: number; pendingBytes: number;
  pendingFrames: number; maxSequence: number; controlChars: number;
}>;
export class RelayProtocolError extends Error {}
export function normalizeRelayProtocol(value?: unknown): RelayProtocol;
export interface RelaySnapshot {
  phase: RelayPhase; opened: boolean; attempt: number; sent: number; received: number;
  acknowledged: number; pendingFrames: number; pendingBytes: number; deadline: number | null;
}
export type RelayControl =
  | { type: 'pong'; text: string }
  | { type: 'ack' }
  | { type: 'ready'; resumed: boolean; frames: Uint8Array<ArrayBuffer>[] };
export class ResumableRelaySession {
  constructor(token: string);
  get snapshot(): RelaySnapshot;
  canEnqueue(payloadBytes?: number, duringRecovery?: boolean): boolean;
  beginAttempt(now: number): string;
  interrupt(now: number): void;
  timeout(now: number): 'resume-expired' | 'handshake-timeout' | 'idle-timeout' | null;
  receiveText(text: string, now: number): RelayControl;
  replayQueued(now: number): void;
  finishRecovery(now: number): void;
  noteInboundActivity(now: number): void;
  enqueue(payload: Uint8Array, duringRecovery?: boolean): Uint8Array<ArrayBuffer>;
  markOffered(frame: Uint8Array): void;
  receiveBinary(frame: Uint8Array, now: number, retain: (payload: Uint8Array<ArrayBuffer>) => boolean): { duplicate: boolean; text: string };
  close(): void;
}
