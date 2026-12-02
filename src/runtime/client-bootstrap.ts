import type { LegacyClientSocket, NetworkSocketState } from '../network/client-socket';
import type { RelayProtocol } from '../network/relay-resume-protocol.mjs';
import type { LastROLoginPhase } from '../network/lastro-login-http';
import type { AvailableServerProfile } from '../servers/server-profile';
import { buildClientConfig, type ClientCredentials, type V2ClientConfig } from './client-config';
import { installDebugAccessGuard } from './debug-access';
import { IS_NATIVE_BUILD, IS_WEB_BUILD } from './build-target';
import { nativeResourceBaseUrl } from '../resources/native-resource-fetch';
import { createDirectHttpFetch, NATIVE_UPDATE_MANIFEST_URL } from '../resources/direct-http-resource';
import { getAvailableServerProfile } from '../servers/server-profiles';
import { resolveOfficialServerProfile, refreshOfficialOnlineProfiles } from '../servers/online-profile-cache';
import { getAssetDecoder, preloadAssetDecoder } from './asset-decoder';

export interface BootstrapOptions {
  assistantEnabled?: boolean;
  mount: HTMLElement;
  profile: AvailableServerProfile;
  credentials: ClientCredentials;
  socketFactory?: (host: string, port: number) => LegacyClientSocket;
  runtimeUrl?: string;
}

interface ExecutableAssetManifest {
  files: readonly { path: string; kind: string; bytes: number; sha256: string }[];
}

interface StartupDiagnostics {
  phase(name: string): void;
  fail(reason: string, error?: unknown): void;
  ready(): void;
}

declare global {
  var LastROStartupDiagnostics: StartupDiagnostics | undefined;
  var ROConfig: V2ClientConfig | undefined;
  var LastRODirectSocketFactory: ((host: string, port: number) => LegacyClientSocket) | undefined;
  var LastRORelaySocketFactory: ((url: string, protocol?: RelayProtocol) => LegacyClientSocket) | undefined;
  var LastROReportRelayState: ((state?: NetworkSocketState) => void) | undefined;
  var LastRORelayNetworkState: NetworkSocketState | undefined;
  var LastROLoginRegistration: ((phase: LastROLoginPhase, nid: number, username: string, password: string) => void) | undefined;
  var LastROPartyHttpRequest: ((nid: number, action: 'list' | 'get' | 'info' | 'search' | 'add' | 'del', form: FormData) => Promise<Record<string, unknown>>) | undefined;
  var LastRODirectSocketsSupported: boolean | undefined;
  var LastROWebBuild: boolean | undefined;
  var LastRONativeBuild: boolean | undefined;
  var LastROFetchNativeUpdateManifest: (() => Promise<Response>) | undefined;
  var LastROResolveServerConnection: ((profile: Record<string, unknown>) => Record<string, unknown>) | undefined;
  var LastROResourceRoots: readonly string[] | undefined;
  var LastROExecutableManifest: ExecutableAssetManifest | undefined;
  var LastROAssetDecoder: ReturnType<typeof getAssetDecoder> | undefined;
}

const IWA_RESOURCE_ROOTS = Object.freeze([
  'https://game.lastro.cn/ro/client_re/',
  'https://rodata.ltsd.ro/ro/client_re/'
] as const);
const WEB_RESOURCE_ROOTS = Object.freeze([
  'https://rodata.ltsd.ro/ro/client_re/'
] as const);

export async function parseExecutableAssetManifest(response: Response): Promise<ExecutableAssetManifest> {
  if (!response.ok) throw new Error(`核心资源清单加载失败 (${response.status})`);
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('json')) {
    throw new Error(`核心资源清单返回了 ${contentType || '非 JSON 内容'}；请重启 Vite 开发服务器后再安装 Dev Proxy`);
  }
  const manifest = await response.json() as ExecutableAssetManifest;
  if (!manifest || !Array.isArray(manifest.files)) throw new Error('核心资源清单格式无效');
  const files = manifest.files.map(entry => Object.freeze({ ...entry }));
  return Object.freeze({ files: Object.freeze(files) });
}

async function loadExecutableManifest(): Promise<ExecutableAssetManifest> {
  const response = await fetch(new URL('/core/executable-assets.json', window.location.href));
  return parseExecutableAssetManifest(response);
}

function reportRelayState(state?: NetworkSocketState): void {
  const previous = globalThis.LastRORelayNetworkState;
  globalThis.LastRORelayNetworkState = state;
  const recovering = state?.phase === 'reconnecting' || state?.phase === 'recovering';
  const wasRecovering = previous?.phase === 'reconnecting' || previous?.phase === 'recovering';
  if (recovering && wasRecovering) return;
  let status = document.getElementById('lastro-relay-status');
  const message = recovering ? '网络连接中断，正在尝试恢复……'
    : wasRecovering && state?.phase === 'connected' ? '网络连接已恢复'
      : wasRecovering && state?.phase === 'closed' ? '连接恢复失败，请重新连接游戏服务器。' : '';
  if (message && !status) {
    status = document.createElement('p');
    status.id = 'lastro-relay-status';
    status.setAttribute('role', 'status');
    document.body.append(status);
  }
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
  if (message && !recovering) {
    setTimeout(() => {
      if (globalThis.LastRORelayNetworkState === state) status.hidden = true;
    }, 3500);
  }
}

export async function bootstrapV2Client(options: BootstrapOptions): Promise<void> {
  if (options.runtimeUrl !== undefined && options.runtimeUrl !== '/runtime/Online.js') throw new Error('只能加载客户端内置运行程序');
  globalThis.LastROWebBuild = IS_WEB_BUILD;
  if (IS_NATIVE_BUILD) globalThis.LastRONativeBuild = true;
  let sendLastROLoginPost: ((phase: LastROLoginPhase, nid: number, username: string, password: string) => void) | undefined;
  let prepareLastROLoginSession: (() => Promise<void>) | undefined;
  globalThis.LastRODirectSocketsSupported = IS_WEB_BUILD ? false : undefined;
  globalThis.LastRODirectSocketFactory = undefined;
  globalThis.LastRORelaySocketFactory = undefined;
  globalThis.LastROReportRelayState = reportRelayState;
  globalThis.LastRORelayNetworkState = undefined;
  globalThis.LastROFetchNativeUpdateManifest = undefined;
  globalThis.LastROPartyHttpRequest = undefined;
  installDebugAccessGuard(window);
  globalThis.LastROResolveServerConnection = (candidate) => {
    const id = candidate.id;
    if (typeof id !== 'string') return candidate;
    try {
      const profile = resolveOfficialServerProfile(getAvailableServerProfile(id));
      return {
        ...candidate,
        address: profile.loginAddress, port: profile.loginPort,
        version: profile.version, langtype: profile.langtype,
        relayEndpoint: profile.relayEndpoint,
        packetKeys: profile.packetKeys,
      };
    } catch { return candidate; }
  };
  globalThis.ROConfig = buildClientConfig(options.profile, options.credentials, { assistantEnabled: options.assistantEnabled });
  // Do not block the UI or load downloaded scripts as executable code.
  if (IS_NATIVE_BUILD) {
    const url = new URL('official/ro/Online.js', nativeResourceBaseUrl());
    void refreshOfficialOnlineProfiles({ fetcher: () => fetch(url, { credentials: 'omit', redirect: 'error' }) }).catch(() => undefined);
  } else if (!IS_WEB_BUILD) void refreshOfficialOnlineProfiles().catch(() => undefined);
  const mount = options.mount;
  globalThis.LastROStartupDiagnostics?.phase('读取核心资源清单');
  const manifest = await loadExecutableManifest();
  if (!IS_WEB_BUILD) {
    globalThis.LastROStartupDiagnostics?.phase('加载网络模块');
    if (IS_NATIVE_BUILD) {
      const [socket, loginHttp, tls] = await Promise.all([
        import('../network/native-socket'), import('../network/lastro-login-http'), import('../network/native-tls-streams'),
      ]);
      const factories = socket.createNativeSocketFactories();
      const httpOptions = { openStreams: tls.openNativeTlsStreams };
      globalThis.LastRODirectSocketsSupported = true;
      globalThis.LastRODirectSocketFactory = options.socketFactory ?? factories.direct;
      globalThis.LastRORelaySocketFactory = factories.relay;
      sendLastROLoginPost = (phase, nid, username, password) => loginHttp.sendLastROLoginPost(phase, nid, username, password, httpOptions);
      globalThis.LastROPartyHttpRequest = (nid, action, form) => loginHttp.requestLastROPartyOverTLS(nid, action, form, httpOptions);
      prepareLastROLoginSession = () => loginHttp.prepareLastROLoginSession(httpOptions);
    } else {
      const socketFactory = await import('../network/socket-factory');
      const loginHttp = await import('../network/lastro-login-http');
      const relaySocket = await import('../network/relay-websocket');
      globalThis.LastRODirectSocketsSupported = socketFactory.isDirectSocketsSupported();
      globalThis.LastRODirectSocketFactory = options.socketFactory ?? socketFactory.createDirectSocket;
      // The official relay rejects the isolated-app:// Origin of browser WebSockets.
      if (globalThis.LastRODirectSocketsSupported) {
        globalThis.LastRORelaySocketFactory = (url, relayProtocol) => relaySocket.createRelaySocket(url, { relayProtocol });
        const fetchUpdate = createDirectHttpFetch({ allowNativeUpdateManifest: true });
        globalThis.LastROFetchNativeUpdateManifest = () => fetchUpdate(NATIVE_UPDATE_MANIFEST_URL);
      }
      sendLastROLoginPost = loginHttp.sendLastROLoginPost;
      globalThis.LastROPartyHttpRequest = (nid, action, form) => loginHttp.requestLastROPartyOverTLS(nid, action, form);
      prepareLastROLoginSession = loginHttp.prepareLastROLoginSession;
    }
    globalThis.LastROLoginRegistration = (phase, nid, username, password) => {
      void Promise.resolve(sendLastROLoginPost?.(phase, nid, username, password)).catch(() => {
        // Never include credentials, request bodies or server responses in UI/logs.
        let warning = document.getElementById('lastro-secure-login-status');
        if (!warning) {
          warning = document.createElement('p'); warning.id = 'lastro-secure-login-status';
          warning.setAttribute('role', 'alert'); mount.prepend(warning);
        }
        warning.textContent = '登录辅助请求未完成，请检查服务器连接。';
      });
    };
    // Fetch Yii2's CSRF cookie/token before the login packet is sent.
    if (prepareLastROLoginSession) void prepareLastROLoginSession().catch(() => undefined);
  } else {
    const relay = await import('../network/browser-relay-websocket');
    globalThis.LastRORelaySocketFactory = relay.createBrowserRelaySocket;
    globalThis.LastROLoginRegistration = undefined;
  }
  globalThis.LastROResourceRoots = IS_WEB_BUILD ? WEB_RESOURCE_ROOTS : IWA_RESOURCE_ROOTS;
  globalThis.LastROExecutableManifest = manifest;
  await preloadAssetDecoder(manifest.files, new URL('/core/', window.location.href));
  globalThis.LastROAssetDecoder = getAssetDecoder();
  globalThis.LastROStartupDiagnostics?.phase('加载游戏运行时 Online.js');
  await import(/* @vite-ignore */ '/runtime/Online.js');
}
