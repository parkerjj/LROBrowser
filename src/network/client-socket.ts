export interface NetworkSocketState {
  phase: 'connecting' | 'connected' | 'reconnecting' | 'recovering' | 'closed';
  protocol?: 'resume' | 'legacy';
  recoveryCount?: number;
  recoveryMs?: number;
  pendingFrames?: number;
  pendingBytes?: number;
}

export interface LegacyClientSocket {
  connected: boolean;
  isZone?: boolean;
  handoffPending?: boolean;
  onComplete?: (success: boolean) => void;
  onMessage?: (buffer: ArrayBuffer) => void;
  onClose?: (error?: unknown) => void;
  onState?: (state: NetworkSocketState) => void;
  canSend?(bytes?: number, duringRecovery?: boolean): boolean;
  send(buffer: ArrayBuffer, duringRecovery?: boolean): boolean | void;
  // A resumable relay reports whether its bounded close handshake was confirmed.
  close(mapRestart?: boolean): void | Promise<boolean>;
}
