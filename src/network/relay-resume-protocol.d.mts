export type RelayProtocol = 'auto' | 'resume' | 'legacy';
export type RelayPhase = 'new' | 'handshake' | 'replaying' | 'ready' | 'waiting' | 'closed';
export const RELAY_RESUME_PROTOCOL: 'wsproxy.resume.v1';
export const RESUME_LIMITS: Readonly<{
  initialHandshakeMs: number; resumeHandshakeMs: number; inboundIdleMs: number;
  retryIntervalMs: number; resumeWindowMs: number; pendingBytes: number;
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
  | { type: 'ready'; resumed: boolean; frames: Uint8Array[] };
export class ResumableRelaySession {
  constructor(token: string);
  get snapshot(): RelaySnapshot;
  beginAttempt(now: number): string;
  interrupt(now: number): void;
  timeout(now: number): 'resume-expired' | 'handshake-timeout' | 'idle-timeout' | null;
  receiveText(text: string, now: number): RelayControl;
  replayQueued(now: number): void;
  enqueue(payload: Uint8Array): Uint8Array;
  receiveBinary(frame: Uint8Array, now: number, retain: (payload: Uint8Array) => boolean): { duplicate: boolean; text: string };
  close(): void;
}
