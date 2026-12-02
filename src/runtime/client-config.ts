import type { AvailableServerProfile } from '../servers/server-profile';
import { getAvailableServerProfile, LASTRO_SERVER_PROFILES } from '../servers/server-profiles';
import { validateAccountCredentials } from '../accounts/account-storage.mjs';
import { readLoginPreferences } from './login-preferences.mjs';
import type { RelayProtocol } from '../network/relay-resume-protocol.mjs';
import { IS_WEB_BUILD } from './build-target';
import { resolveOfficialServerProfile } from '../servers/online-profile-cache';

export interface ClientCredentials {
  username: string;
  password: string;
}

export interface V2ClientConfig {
  readonly connectionMode: 'direct' | 'relay';
  readonly relayProtocol: RelayProtocol;
  readonly lroAssistantEnabled: boolean;
  readonly enableAdventurerAgency: true;
  readonly lroAssistantProfile: string;
  readonly servers: readonly [Readonly<Record<string, unknown>>];
  readonly autoLogin: readonly [string, string] | null;
  readonly loginServerProfiles: readonly Readonly<Record<string, unknown>>[];
  readonly lastroProtocol: true;
  readonly lastroCustomPackets: true;
  readonly packetKeys: readonly [number, number, number];
  readonly clientHash: string;
  readonly clientVer: number;
  readonly lastroNid: number;
  readonly lastroLoginCheck: boolean;
  readonly lastroLoginCheckin: boolean;
  readonly packetver: number;
  readonly renewal: true;
  readonly forceLegacyLoginSkin: true;
  readonly clientRoot: 'core/';
  readonly luaRoot: 'core/data/luafiles514/lua files/';
  readonly systemRoot: 'core/System/';
  readonly customWasmUri: 'core/wasm/liblua5.1.wasm';
  readonly resourceProfileId: 'lastro-public';
  readonly remoteClient: string;
  readonly resourcePathCharset: string;
  readonly lastroDataCharset: string;
  readonly statusDescriptionCharset: string;
  readonly networkCharset: string;
  readonly loadLua: true;
  readonly skipIntro: true;
  readonly skipServerList: true;
  readonly enableCashShop: true;
  readonly enableRefineUI: true;
  readonly enableMapName: true;
  readonly enableAchievements: true;
  readonly customItemInfo: readonly string[];
  readonly development: false;
  readonly enableConsole: false;
  readonly debug: false;
  readonly debugAI: false;
  readonly packetDump: false;
  readonly debugUseLegacyMapEnter: false;
  readonly debugEnterUnknown: null;
  readonly debugEnterSex: null;
}

export function buildClientConfig(profile: AvailableServerProfile, credentials: ClientCredentials, options: { assistantEnabled?: boolean } = {}): V2ClientConfig {
  const available = resolveOfficialServerProfile(getAvailableServerProfile(profile.id));
  const hasUsername = Boolean(credentials.username);
  const hasPassword = Boolean(credentials.password);
  if (hasUsername !== hasPassword) throw new Error('账号资料不完整');
  if (hasUsername) validateAccountCredentials(credentials.username, credentials.password);
  let pendingLogin: readonly [string, string] | null = hasUsername ? Object.freeze([credentials.username, credentials.password] as const) : null;
  const server = Object.freeze({
    id: available.id,
    display: available.displayName,
    address: available.loginAddress,
    port: available.loginPort,
    version: available.version,
    langtype: available.langtype,
    relayEndpoint: available.relayEndpoint,
    disableKorean: true,
    // Character/map servers can advertise loopback addresses behind the public host.
    forceUseAddress: true,
    packetver: available.packetver,
    renewal: true,
    packetKeys: available.packetKeys,
    clientHash: available.clientHash,
    clientVer: available.clientVer,
    lastroNid: available.lastroNid,
  });
  const loginServerProfiles = Object.freeze([
    ...LASTRO_SERVER_PROFILES.map(original => original.availability === 'available'
      ? ((candidate) => Object.freeze({
        id: candidate.id, label: candidate.displayName, availability: candidate.availability,
        address: candidate.loginAddress, port: candidate.loginPort, version: candidate.version,
        langtype: candidate.langtype, packetver: candidate.packetver,
        relayEndpoint: candidate.relayEndpoint,
        disableKorean: true, forceUseAddress: true,
        packetKeys: candidate.packetKeys, clientHash: candidate.clientHash,
        clientVer: candidate.clientVer, lastroNid: candidate.lastroNid,
      }))(resolveOfficialServerProfile(original))
      : Object.freeze({ id: original.id, label: original.displayName, availability: original.availability,
        unavailableReason: original.unavailableReason }),
  )]);
  const preferences = readLoginPreferences();
  return Object.freeze({
    connectionMode: IS_WEB_BUILD ? 'relay' : preferences.connectionMode,
    relayProtocol: preferences.relayProtocol,
    lroAssistantEnabled: options.assistantEnabled !== false,
    enableAdventurerAgency: true,
    lroAssistantProfile: available.id,
    servers: Object.freeze([server] as const),
    get autoLogin() { const value = pendingLogin; pendingLogin = null; return value; },
    loginServerProfiles,
    lastroProtocol: true,
    lastroCustomPackets: true,
    packetKeys: Object.freeze([...available.packetKeys] as [number, number, number]),
    clientHash: available.clientHash,
    clientVer: available.clientVer,
    lastroNid: available.lastroNid,
    lastroLoginCheck: false,
    lastroLoginCheckin: true,
    packetver: available.packetver,
    // PacketStructure reads the global mode before LoginEngine selects a server.
    renewal: true,
    forceLegacyLoginSkin: true,
    clientRoot: 'core/',
    luaRoot: 'core/data/luafiles514/lua files/',
    systemRoot: 'core/System/',
    customWasmUri: 'core/wasm/liblua5.1.wasm',
    resourceProfileId: available.resourceProfileId,
    remoteClient: IS_WEB_BUILD ? 'https://rodata.ltsd.ro/ro/client_re/' : 'https://game.lastro.cn/ro/client_re/',
    resourcePathCharset: 'gbk', lastroDataCharset: 'gbk', statusDescriptionCharset: 'gbk', networkCharset: 'gbk',
    loadLua: true, skipIntro: true, skipServerList: true, enableCashShop: true, enableRefineUI: true, enableMapName: true, enableAchievements: true,
    // _61 is a superset revision of _59; the loader rebuilds whole entries, so _59 had no effect.
    customItemInfo: Object.freeze(['System/itemInfo_re_61.lua']),
    development: false,
    enableConsole: false,
    debug: false, debugAI: false, packetDump: false,
    debugUseLegacyMapEnter: false, debugEnterUnknown: null, debugEnterSex: null,
  });
}
