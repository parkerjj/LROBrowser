import type { AvailableServerId } from '../servers/server-profile';
import type { RelayProtocol } from '../network/relay-resume-protocol.mjs';
export interface LoginPreferences {
  connectionMode: 'relay' | 'direct';
  serverProfileId: AvailableServerId;
  relayProtocol: RelayProtocol;
}
export function readLoginPreferences(): LoginPreferences;
export function saveLoginPreferences(selection: Omit<LoginPreferences, 'relayProtocol'> & { relayProtocol?: RelayProtocol }): void;
export { normalizeRelayProtocol } from '../network/relay-resume-protocol.mjs';
