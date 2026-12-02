import { createEncryptedAccountStorage, validateAccountCredentials } from '../accounts/account-storage.mjs';
import { normalizeRelayProtocol, saveLoginPreferences } from './login-preferences.mjs';

const UNAVAILABLE_REASON = 'App服协议参数尚未完成验证';
const NATIVE_UPDATE_MANIFEST = 'https://client.ltsd.ro/native/latest.json';
// Unreleased IWA builds keep the placeholder manifest version.
const UNRELEASED_VERSION = '0.1.0';
let activeLogin;
const installed = new WeakMap();
const VERSION_PATTERN = /^\d+(?:\.\d+)*$/;
const NATIVE_RELEASE_VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;

function nativeArtifactUrl(version, suffix) {
  return new globalThis.URL(`${version}/LRO-Client-${version}-${suffix}`, NATIVE_UPDATE_MANIFEST).href;
}

function isNativeArtifact(entry, url) {
  return entry?.url === url && typeof entry.sha256 === 'string' && /^[a-f\d]{64}$/i.test(entry.sha256)
    && Number.isSafeInteger(entry.size) && entry.size > 0;
}

function isNativeUpdaterArtifact(entry, url) {
  return isNativeArtifact(entry, url) && typeof entry.signature === 'string' && entry.signature.trim() !== '';
}

function selectNativeInstallers(manifest) {
  const version = manifest?.version;
  if (typeof version !== 'string' || !NATIVE_RELEASE_VERSION.test(version)) return null;
  const windows = nativeArtifactUrl(version, 'windows-x64-setup.exe');
  const mac = nativeArtifactUrl(version, 'macos-universal.dmg');
  if (Object.hasOwn(manifest, 'installers')) {
    return {
      version,
      windows: isNativeArtifact(manifest.installers?.['windows-x86_64'], windows) ? windows : null,
      mac: isNativeArtifact(manifest.installers?.['darwin-universal'], mac) ? mac : null,
    };
  }
  // Older feeds list the universal Mac updater archive; its matching DMG is the installer.
  const macUpdater = nativeArtifactUrl(version, 'macos-universal.app.tar.gz');
  return {
    version,
    windows: isNativeUpdaterArtifact(manifest.platforms?.['windows-x86_64'], windows) ? windows : null,
    mac: ['darwin-aarch64', 'darwin-x86_64'].some(platform =>
      isNativeUpdaterArtifact(manifest.platforms?.[platform], macUpdater)) ? mac : null,
  };
}

async function readInstalledVersion() {
  const response = await globalThis.fetch('/.well-known/manifest.webmanifest', { cache: 'no-store' });
  const version = response.ok ? (await response.json())?.version : undefined;
  return typeof version === 'string' && VERSION_PATTERN.test(version) ? version : null;
}

export function beforeLastROLoginConnect(username, password) {
  try { validateAccountCredentials(username, password); } catch { return false; }
  return activeLogin?.before(username, password) ?? false;
}
export function afterLastROLoginPassword(username, password) {
  activeLogin?.after(username, password);
}
function removePrivateLoginPanel(htmlText) {
  const start = htmlText.indexOf('<div class="quick-login-panel">');
  if (start === -1) return htmlText;
  const rootEnd = htmlText.lastIndexOf('</div>');
  const panelEnd = htmlText.lastIndexOf('</div>', rootEnd - 1);
  if (panelEnd < start) return htmlText;
  return `${htmlText.slice(0, start)}${htmlText.slice(panelEnd + '</div>'.length)}`;
}

export function decorateLastROLoginTemplate(name, htmlText) {
  if (!name.startsWith('WinLogin') || htmlText.includes('data-lastro-login-panel')) return htmlText;
  const cleaned = removePrivateLoginPanel(htmlText);
  const closingIndex = cleaned.lastIndexOf('</div>');
  if (closingIndex === -1) return cleaned;
  const directModeButton = globalThis.LastROWebBuild === true ? '' : '<button type="button" data-connection-mode="direct">直连</button>';
  const panel = '<section class="lastro-login-panel" data-lastro-login-panel>'
    + '<div class="lastro-login-brand"><img src="/icons/icon-64.png" alt="" width="32" height="32"><span>LRO进阶客户端</span></div>'
    + '<section class="lastro-login-modes"><h3>连接模式</h3>'
    + '<div class="lastro-mode-list"><button type="button" data-connection-mode="relay">传统</button>'
    + directModeButton + '</div>'
    + '<p class="lastro-mode-description" data-lastro-mode-description></p>'
    + '<label class="lastro-relay-setting" data-lastro-relay-setting>中转连接协议'
    + '<select data-lastro-relay-protocol><option value="auto">新版优先（推荐，默认）</option>'
    + '<option value="resume">强制新版</option><option value="legacy">兼容旧版</option></select></label></section>'
    + '<section class="lastro-login-servers"><h3>服务器</h3><div class="lastro-server-list" data-lastro-server-list></div></section>'
    + '<section class="lastro-account-view" data-lastro-view="list">'
    + '<h3>快捷登录</h3>'
    + '<div class="lastro-account-list" data-lastro-account-list></div>'
    + '<button type="button" class="lastro-account-empty" data-lastro-action="add" data-lastro-empty hidden>'
    + '<span class="lastro-empty-icon">+</span>'
    + '<span class="lastro-empty-title">添加快捷登录</span>'
    + '<span class="lastro-empty-hint">保存账号后，双击卡片即可登录</span>'
    + '</button>'
    + '<div class="lastro-account-toolbar">'
    + '<button type="button" data-lastro-action="add">+ 添加账号</button>'
    + '<button type="button" class="lastro-primary" data-lastro-action="login" disabled>登录</button>'
    + '</div></section>'
    + '<form class="lastro-account-view" data-lastro-view="edit" data-lastro-account-form hidden>'
    + '<h3 data-lastro-form-title>添加账号</h3>'
    + '<p class="lastro-edit-server">服务器：<b data-lastro-edit-server></b></p>'
    + '<label>备注<input data-lastro-account-label type="text" autocomplete="off" placeholder="选填，例如：主号"></label>'
    + '<label>账号<input data-lastro-account-username type="text" autocomplete="username"></label>'
    + '<label>密码<input data-lastro-account-password type="password" autocomplete="current-password"></label>'
    + '<div class="lastro-account-toolbar lastro-edit-actions">'
    + '<button type="button" class="lastro-danger" data-lastro-action="delete">删除</button>'
    + '<button type="button" data-lastro-action="cancel">取消</button>'
    + '<button type="button" data-lastro-action="login-only">仅登录不保存</button>'
    + '<button type="button" class="lastro-primary" data-lastro-action="save">保存</button>'
    + '</div></form>'
    + '<p class="lastro-login-message" data-lastro-login-message role="status"></p>'
    + '<footer class="lastro-login-dedication">'
    + '<span class="lastro-dedication-heart" aria-hidden="true">♥</span>'
    + '<span class="lastro-dedication-text"><span>此项目献给最珍爱的</span> <strong>北京Sara服 · 寳包</strong></span>'
    + '<span class="lastro-dedication-heart" aria-hidden="true">♥</span>'
    + '</footer>'
    + '<div class="lastro-version" data-lastro-version hidden>'
    + '<div class="lastro-version-controls">'
    + '<button type="button" class="lastro-version-badge" data-lastro-version-badge disabled hidden></button>'
    + '<button type="button" class="lastro-version-badge" data-lastro-action="check-native-update" hidden>检查客户端更新</button>'
    + '</div>'
    + '<div class="lastro-update-detail" id="lastro-update-detail" data-lastro-update-detail hidden>'
    + '<p data-lastro-update-text></p><p data-lastro-native-update-status role="status"></p>'
    + '<div class="lastro-account-toolbar" data-lastro-update-downloads hidden>'
    + '<a data-lastro-update-download="windows" target="_blank" rel="noopener noreferrer" hidden>Windows（.exe）</a>'
    + '<a data-lastro-update-download="mac" target="_blank" rel="noopener noreferrer" hidden>macOS（.dmg）</a>'
    + '</div></div>'
    + '</div></section>';
  return `${cleaned.slice(0, closingIndex)}${panel}${cleaned.slice(closingIndex)}`;
}

export function decorateLastROLoginStyles(name, cssText) {
  if (!name.startsWith('WinLogin') || cssText.includes('.lastro-login-panel')) return cssText;
  // The legacy skin positions every #WinLogin input, including panel descendants.
  cssText += '\n#WinLogin .lastro-login-panel input { position: static; left: auto; top: auto; width: 100%; height: auto; min-height: 30px; box-sizing: border-box; margin-top: 4px; padding: 5px 9px; border: 1px solid #d7e0ea; border-radius: 6px; background: #fff; color: #243447; font: 12px/1.4 "Segoe UI", "Microsoft YaHei", sans-serif; }';
  return `${cssText}
.lastro-login-panel { position: absolute; top: 0; left: calc(100% + 12px); z-index: 20; width: 400px; max-height: min(400px, calc(50dvh - 22px)); overflow-y: auto; box-sizing: border-box; padding: 14px; background: #fff; border: 1px solid #e3e9f2; border-radius: 10px; box-shadow: 0 10px 28px rgba(30, 55, 90, .18); color: #243447; font: 12px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; }
.lastro-login-panel h3 { margin: 0 0 8px; font-size: 12px; font-weight: 600; color: #55677c; }
.lastro-login-message { min-height: 16px; margin: 0 0 8px; font-size: 11px; color: #7a8ba0; white-space: pre-wrap; }
.lastro-login-message { margin: 8px 0 0; }
.lastro-login-modes, .lastro-login-servers { margin-bottom: 12px; }
.lastro-mode-description { margin: 5px 0 0; color: #7a8ba0; font-size: 11px; white-space: nowrap; }
.lastro-relay-setting:not([hidden]) { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
.lastro-relay-setting select { min-height: 28px; padding: 3px 6px; border: 1px solid #d7e0ea; border-radius: 6px; background: #fff; color: #243447; font: inherit; }
.lastro-mode-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.lastro-server-list { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.lastro-login-panel button { box-sizing: border-box; min-height: 28px; padding: 4px 10px; overflow: hidden; border: 1px solid #d7e0ea; border-radius: 6px; background: #fff; color: #243447; font: 12px/1.4 "Segoe UI", "Microsoft YaHei", sans-serif; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.lastro-login-panel button:hover { border-color: #4a90d9; color: #4a90d9; }
.lastro-login-panel button:disabled { opacity: .45; cursor: default; }
.lastro-login-panel button:disabled:hover { border-color: #d7e0ea; color: #243447; }
.lastro-server-list button[data-selected="true"], .lastro-mode-list button[data-selected="true"] { border-color: #4a90d9; background: #eaf3fc; color: #2f6fb2; font-weight: 600; }
.lastro-account-list { display: flex; flex-direction: column; gap: 6px; }
.lastro-account-card { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid #e3e9f2; border-radius: 8px; background: #fff; cursor: pointer; transition: border-color .12s, background .12s; }
.lastro-account-card:hover { border-color: #b9d2ec; background: #f7fbff; }
.lastro-account-card[data-selected="true"] { border-color: #4a90d9; background: #eaf3fc; }
.lastro-account-avatar { flex: none; width: 28px; height: 28px; border-radius: 50%; background: #e3eefb; color: #4a90d9; font-size: 13px; font-weight: 600; text-align: center; line-height: 28px; }
.lastro-account-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.lastro-account-title { overflow: hidden; font-size: 12px; font-weight: 600; color: #243447; text-overflow: ellipsis; white-space: nowrap; }
.lastro-account-sub { overflow: hidden; font-size: 11px; color: #7a8ba0; text-overflow: ellipsis; white-space: nowrap; }
.lastro-account-card-actions { flex: none; display: flex; gap: 4px; opacity: 0; transition: opacity .12s; }
.lastro-account-card:hover .lastro-account-card-actions, .lastro-account-card[data-selected="true"] .lastro-account-card-actions { opacity: 1; }
.lastro-account-card-actions button { min-height: 22px; padding: 1px 7px; font-size: 11px; }
.lastro-account-empty { width: 100%; padding: 14px 8px; border: 1.5px dashed #c3d3e4; border-radius: 8px; background: #f8fbfe; text-align: center; }
.lastro-account-empty:not([hidden]) { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.lastro-account-empty:hover { border-color: #4a90d9; background: #f0f7ff; }
.lastro-empty-icon { font-size: 18px; line-height: 1; color: #4a90d9; }
.lastro-empty-title { font-size: 12px; font-weight: 600; color: #4a90d9; }
.lastro-empty-hint { font-size: 11px; color: #7a8ba0; }
.lastro-account-toolbar { display: flex; gap: 8px; margin-top: 10px; }
.lastro-account-toolbar button { flex: 1; }
.lastro-login-panel button.lastro-primary { border-color: #4a90d9; background: #4a90d9; color: #fff; font-weight: 600; }
.lastro-login-panel button.lastro-primary:hover { background: #3b7fc4; }
.lastro-login-panel button.lastro-primary:disabled:hover { background: #4a90d9; color: #fff; }
.lastro-login-panel button.lastro-danger { border-color: #eccccc; background: #fdf6f6; color: #c04545; }
.lastro-login-panel button.lastro-danger:hover { border-color: #c04545; color: #c04545; }
.lastro-edit-server { margin: 0 0 4px; font-size: 11px; color: #7a8ba0; }
.lastro-edit-server b { color: #243447; }
.lastro-login-panel label { display: block; margin: 8px 0 0; font-size: 12px; color: #55677c; }
.lastro-login-panel input:focus { border-color: #4a90d9; outline: 2px solid rgba(74, 144, 217, .2); }
.lastro-edit-actions { flex-wrap: wrap; }
.lastro-login-brand { position: fixed; left: max(16px, env(safe-area-inset-left)); top: max(16px, env(safe-area-inset-top)); z-index: 30; display: flex; align-items: center; gap: 10px; box-sizing: border-box; padding: 6px 18px 6px 8px; border: 1px solid rgba(255, 255, 255, .95); border-radius: 24px; background: rgba(255, 250, 252, .9); backdrop-filter: blur(8px); box-shadow: 0 3px 14px rgba(83, 42, 65, .12); color: #735766; font: 600 16px/1.5 Arial, "Microsoft YaHei", "MiSans", "LastRO Glyph Fallback", sans-serif; white-space: nowrap; pointer-events: none; }
.lastro-login-brand img { flex: none; width: 32px; height: 32px; }
.lastro-login-dedication { position: fixed; left: 50%; bottom: max(20px, env(safe-area-inset-bottom)); transform: translateX(-50%); display: flex; align-items: center; justify-content: center; gap: 14px; width: 560px; max-width: calc(100vw - 32px); min-height: 46px; box-sizing: border-box; padding: 10px 24px; border: 1px solid rgba(255, 255, 255, .95); border-radius: 24px; background: rgba(255, 250, 252, .9); backdrop-filter: blur(8px); box-shadow: 0 3px 14px rgba(83, 42, 65, .12); color: #735766; font: 16px/1.5 Arial, "Microsoft YaHei", "MiSans", "LastRO Glyph Fallback", sans-serif; text-align: center; pointer-events: none; }
.lastro-dedication-text { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 8px; }
.lastro-dedication-text > span, .lastro-dedication-text > strong { white-space: nowrap; }
.lastro-dedication-text strong { color: #c74c70; font-weight: 600; }
.lastro-dedication-heart { flex: none; color: #ec7090; font: 20px/1 Arial, sans-serif; }
.lastro-version { position: fixed; right: max(16px, env(safe-area-inset-right)); bottom: max(16px, env(safe-area-inset-bottom)); z-index: 30; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font: 12px/1.4 "Segoe UI", "Microsoft YaHei", sans-serif; }
.lastro-version[hidden], .lastro-version [hidden] { display: none; }
.lastro-version-controls { display: flex; max-width: calc(100vw - 32px); flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.lastro-login-panel .lastro-version-badge { min-height: 24px; padding: 2px 12px; border: 1px solid rgba(255, 255, 255, .85); border-radius: 12px; background: rgba(255, 250, 252, .9); color: #735766; font-size: 12px; }
.lastro-login-panel [data-lastro-version-badge]:disabled { opacity: 1; border-color: rgba(255, 255, 255, .85); color: #735766; }
.lastro-login-panel .lastro-version[data-update="available"] .lastro-version-badge { border-color: #e8590c; background: #e8590c; color: #fff; font-weight: 600; animation: lastro-update-pulse 1.6s ease-in-out infinite; }
@keyframes lastro-update-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(232, 89, 12, .55); } 50% { box-shadow: 0 0 0 8px rgba(232, 89, 12, 0); } }
.lastro-update-detail { order: -1; width: 300px; max-width: calc(100vw - 32px); box-sizing: border-box; padding: 12px; border: 1px solid #f0c9a8; border-radius: 8px; background: #fff; box-shadow: 0 4px 16px rgba(0, 0, 0, .18); color: #243447; }
.lastro-update-detail p { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
.lastro-update-detail .lastro-account-toolbar a { flex: 1; box-sizing: border-box; min-height: 28px; padding: 4px 10px; border: 1px solid #4a90d9; border-radius: 6px; background: #4a90d9; color: #fff; font-weight: 600; text-align: center; text-decoration: none; }
@media (prefers-reduced-motion: reduce) {
  .lastro-login-panel .lastro-version[data-update="available"] .lastro-version-badge { animation: none; }
}
@media (max-width: 760px), (max-height: 560px) {
  :host { top: 16px; left: calc(50% - 140px); }
  #WinLogin { top: 0; }
  .lastro-login-panel { top: calc(100% + 12px); left: 50%; transform: translateX(-50%); width: min(400px, calc(100vw - 24px)); max-height: calc(100dvh - 164px); }
  .lastro-login-brand { position: static; width: fit-content; margin-bottom: 12px; }
  .lastro-mode-description { white-space: normal; }
  .lastro-login-dedication { position: static; transform: none; width: 100%; max-width: none; margin-top: 16px; padding: 10px 12px; gap: 10px; font-size: 14px; }
  .lastro-version { position: static; margin-top: 8px; }
}`;
}

function sendLoginRegistration(configs, sender, phase, username, password, reportFailure) {
  const setting = phase === 'check' ? 'lastroLoginCheck' : 'lastroLoginCheckin';
  const enabled = configs?.get?.(setting, phase === 'checkin');
  if (enabled !== true) return;
  if (typeof sender !== 'function') return;
  const nid = Number(configs?.get?.('lastroNid', 0));
  try { Promise.resolve(sender(phase, nid, username, password)).catch(reportFailure); }
  catch { reportFailure(); }
}

function profilesFromConfig(configs) {
  const profiles = configs?.get?.('loginServerProfiles', []);
  return Array.isArray(profiles) ? profiles : [];
}

function formatLastUsed(timestamp) {
  if (!timestamp) return '从未用过';
  const delta = Date.now() - timestamp;
  if (delta < 60000) return '刚刚';
  if (delta < 3600000) return `${Math.floor(delta / 60000)} 分钟前`;
  if (delta < 86400000) return `${Math.floor(delta / 3600000)} 小时前`;
  if (delta < 604800000) return `${Math.floor(delta / 86400000)} 天前`;
  return new Date(timestamp).toLocaleDateString();
}

export function installLastROLogin({ root, component, configs, onAssistantProfileChange }) {
  const panel = root?.querySelector?.('[data-lastro-login-panel]');
  if (!panel) return;
  if (installed.has(panel)) return;
  const modeDescription = panel.querySelector('[data-lastro-mode-description]');
  const relaySetting = panel.querySelector('[data-lastro-relay-setting]');
  const relaySelect = panel.querySelector('[data-lastro-relay-protocol]');
  const message = panel.querySelector('[data-lastro-login-message]');
  const serverList = panel.querySelector('[data-lastro-server-list]');
  const listView = panel.querySelector('[data-lastro-view="list"]');
  const accountList = panel.querySelector('[data-lastro-account-list]');
  const emptyState = panel.querySelector('[data-lastro-empty]');
  const loginButton = panel.querySelector('[data-lastro-action="login"]');
  const form = panel.querySelector('[data-lastro-account-form]');
  const formTitle = panel.querySelector('[data-lastro-form-title]');
  const editServer = panel.querySelector('[data-lastro-edit-server]');
  const labelInput = panel.querySelector('[data-lastro-account-label]');
  const usernameInput = panel.querySelector('[data-lastro-account-username]');
  const passwordInput = panel.querySelector('[data-lastro-account-password]');
  const deleteButton = form?.querySelector('[data-lastro-action="delete"]');
  const nativeUsername = root.querySelector('.user');
  const nativePassword = root.querySelector('.pass');
  const nativeConnect = root.querySelector('.connect');
  if (!modeDescription || !message || !serverList || !listView || !accountList || !emptyState || !loginButton
    || !form || !formTitle || !editServer || !labelInput || !usernameInput || !passwordInput || !deleteButton) return;

  const profiles = profilesFromConfig(configs);
  const currentId = configs?.getServer?.()?.id ?? profiles.find(profile => profile.availability === 'available')?.id;
  let accountsCache = [];
  let selectedAccount;
  let selectedProfileId = currentId;
  let connectionMode = globalThis.LastROWebBuild === true ? 'relay' : (configs?.get?.('connectionMode', 'relay') === 'direct' ? 'direct' : 'relay');
  let relayProtocol = normalizeRelayProtocol(configs?.get?.('relayProtocol', 'auto'));
  let revision = 0;
  let mutationBusy = false;
  let visible = true;
  const storage = createEncryptedAccountStorage();
  const registration = globalThis.LastROLoginRegistration;
  installed.set(panel, true);

  function setMessage(value) {
    message.textContent = value;
  }

  function currentProfile() {
    return profiles.find(profile => profile.id === selectedProfileId);
  }

  function profileLabel(id) {
    return profiles.find(profile => profile.id === id)?.label || id || '';
  }

  function fillNativeCredentials(username, password) {
    if (nativeUsername) nativeUsername.value = username || '';
    if (nativePassword) nativePassword.value = password || '';
  }

  function syncLoginButton() {
    loginButton.disabled = mutationBusy || !selectedAccount
      || connectionMode === 'direct' && globalThis.LastRODirectSocketsSupported === false;
  }

  function showListView() {
    ++revision;
    passwordInput.value = '';
    form.hidden = true;
    listView.hidden = false;
  }

  async function showEditView(account) {
    const requested = ++revision;
    selectedAccount = account;
    formTitle.textContent = account ? '编辑账号' : '添加账号';
    editServer.textContent = profileLabel(selectedProfileId);
    deleteButton.hidden = !account;
    labelInput.value = account?.label || '';
    usernameInput.value = account?.username || '';
    passwordInput.value = '';
    fillNativeCredentials('', '');
    listView.hidden = true;
    form.hidden = false;
    usernameInput.focus();
    if (account) {
      try {
        const loaded = await storage.get(account.id);
        if (requested !== revision || !visible || !loaded || loaded.serverProfileId !== selectedProfileId) return;
        passwordInput.value = loaded.password;
      } catch { if (requested === revision) setMessage('本地密码无法读取，请重新输入并保存'); }
    }
  }

  async function selectAccount(account) {
    const requested = ++revision;
    selectedAccount = account;
    accountList.querySelectorAll('[data-account-id]').forEach(card => {
      card.dataset.selected = String(card.dataset.accountId === account.id);
    });
    fillNativeCredentials(account.username, '');
    try {
      const loaded = await storage.get(account.id);
      if (requested !== revision || !visible || !loaded || loaded.serverProfileId !== selectedProfileId) return;
      fillNativeCredentials(loaded.username, loaded.password);
      setMessage('已载入账号，双击卡片或点击「登录」进入游戏');
    } catch { if (requested === revision) setMessage('本地密码无法读取，请编辑该账号'); }
    syncLoginButton();
  }

  async function loginWithAccount(account) {
    const requested = ++revision;
    selectedAccount = account;
    fillNativeCredentials(account.username, '');
    try {
      const loaded = await storage.get(account.id);
      if (requested !== revision || !visible || !loaded || loaded.serverProfileId !== selectedProfileId) return;
      fillNativeCredentials(loaded.username, loaded.password);
      nativeConnect?.click();
    } catch { if (requested === revision) setMessage('本地密码无法读取，请编辑该账号'); }
  }

  function renderAccounts(accounts) {
    accountsCache = accounts;
    accountList.replaceChildren();
    emptyState.hidden = accounts.length > 0;
    for (const account of accounts) {
      const card = globalThis.document.createElement('div');
      card.className = 'lastro-account-card';
      card.dataset.accountId = account.id;
      card.dataset.selected = String(account.id === selectedAccount?.id);
      card.tabIndex = 0;
      card.title = '单击载入，双击直接登录';
      const avatar = globalThis.document.createElement('span');
      avatar.className = 'lastro-account-avatar';
      avatar.textContent = (account.label || account.username || '?').trim().charAt(0).toUpperCase() || '?';
      const meta = globalThis.document.createElement('span');
      meta.className = 'lastro-account-meta';
      const title = globalThis.document.createElement('span');
      title.className = 'lastro-account-title';
      title.textContent = account.label || account.username;
      const sub = globalThis.document.createElement('span');
      sub.className = 'lastro-account-sub';
      sub.textContent = `${profileLabel(account.serverProfileId)} · ${formatLastUsed(account.lastUsedAt)}`;
      meta.append(title, sub);
      const actions = globalThis.document.createElement('span');
      actions.className = 'lastro-account-card-actions';
      const edit = globalThis.document.createElement('button');
      edit.type = 'button';
      edit.dataset.lastroAction = 'edit';
      edit.textContent = '编辑';
      const remove = globalThis.document.createElement('button');
      remove.type = 'button';
      remove.dataset.lastroAction = 'remove';
      remove.textContent = '删除';
      actions.append(edit, remove);
      card.append(avatar, meta, actions);
      accountList.append(card);
    }
    syncLoginButton();
  }

  async function refreshAccounts() {
    const requested = ++revision;
    try {
      const accounts = await storage.list(selectedProfileId);
      if (requested === revision && visible) renderAccounts(accounts);
    } catch {
      setMessage('本地账号存储不可用，仍可直接填写登录');
    }
  }

  async function deleteAccount(account) {
    if (!account?.id || mutationBusy) return;
    if (typeof globalThis.confirm === 'function'
      && !globalThis.confirm(`确定删除账号「${account.label || account.username}」？`)) return;
    mutationBusy = true;
    syncConnectionControls();
    ++revision;
    fillNativeCredentials('', '');
    passwordInput.value = '';
    try {
      await storage.remove(account.id);
      if (selectedAccount?.id === account.id) selectedAccount = undefined;
      setMessage('已删除');
      showListView();
      await refreshAccounts();
    } catch {
      setMessage('本地账号删除失败');
    } finally { mutationBusy = false; syncConnectionControls(); }
  }

  async function saveFromForm() {
    if (mutationBusy) return;
    const profile = currentProfile();
    if (!profile || profile.availability === 'unavailable') {
      setMessage(profile?.unavailableReason || UNAVAILABLE_REASON);
      return;
    }
    try { validateAccountCredentials(usernameInput.value, passwordInput.value); }
    catch {
      setMessage('账号或密码格式无效');
      return;
    }
    mutationBusy = true;
    syncConnectionControls();
    const requested = ++revision;
    try {
      const saved = await storage.save({
        id: selectedAccount?.id,
        serverProfileId: profile.id,
        label: labelInput.value,
        username: usernameInput.value,
        password: passwordInput.value,
      });
      if (requested !== revision || !visible) return;
      selectedAccount = saved;
      setMessage('已保存');
      showListView();
      await refreshAccounts();
    } catch {
      setMessage('本地账号存储不可用，账号仍可直接登录');
    } finally { mutationBusy = false; syncConnectionControls(); }
  }

  function loginFromFormOnly() {
    try { validateAccountCredentials(usernameInput.value, passwordInput.value); }
    catch {
      setMessage('账号或密码格式无效');
      return;
    }
    fillNativeCredentials(usernameInput.value, passwordInput.value);
    nativeConnect?.click();
  }

  function accountFromCard(card) {
    return accountsCache.find(account => account.id === card?.dataset?.accountId);
  }

  function syncConnectionControls() {
    syncLoginButton();
    for (const button of serverList.querySelectorAll('[data-server-profile]')) {
      const profile = profiles.find(profile => profile.id === button.dataset.serverProfile);
      const modeUnavailable = connectionMode === 'relay' ? profile?.id === 'lastro-app' : profile?.id !== 'lastro-app';
      button.disabled = mutationBusy || profile?.availability === 'unavailable' || modeUnavailable;
      button.dataset.selected = String(profile?.id === selectedProfileId);
      button.setAttribute('aria-pressed', button.dataset.selected);
      button.title = modeUnavailable ? connectionMode === 'relay' ? 'App服不支持传统模式' : '直连暂时仅App服可用' : profile?.unavailableReason || '';
    }
    for (const button of panel.querySelectorAll('[data-connection-mode]')) {
      button.disabled = mutationBusy;
      button.dataset.selected = String(button.dataset.connectionMode === connectionMode);
      button.setAttribute('aria-pressed', button.dataset.selected);
    }
    const blocked = connectionMode === 'direct' && globalThis.LastRODirectSocketsSupported === false;
    if (nativeConnect) nativeConnect.disabled = blocked;
    if (relaySetting) relaySetting.hidden = connectionMode !== 'relay';
    if (relaySelect) {
      relaySelect.value = relayProtocol;
      relaySelect.disabled = mutationBusy || connectionMode !== 'relay';
    }
    modeDescription.textContent = connectionMode === 'relay'
      ? '通过官方中转连接二转服或三转服。'
      : '直连：直连游戏服务器，响应更快速。(此被GM暂时关闭仅App服可用）';
    saveLoginPreferences({ connectionMode, serverProfileId: selectedProfileId, relayProtocol });
  }

  relaySelect?.addEventListener('change', () => {
    if (mutationBusy || connectionMode !== 'relay') return;
    relayProtocol = normalizeRelayProtocol(relaySelect.value);
    configs.set('relayProtocol', relayProtocol);
    saveLoginPreferences({ connectionMode, serverProfileId: selectedProfileId, relayProtocol });
  });

  function applyProfile(profile) {
    component.onServerSelect?.(globalThis.LastROResolveServerConnection?.(profile) || profile);
    selectedProfileId = profile.id;
    selectedAccount = undefined;
    fillNativeCredentials('', '');
    showListView();
    renderAccounts([]);
    setMessage('');
    syncConnectionControls();
    void refreshAccounts();
  }

  function selectProfile(profile) {
    if (mutationBusy || !profile || profile.availability === 'unavailable'
      || (connectionMode === 'relay' ? profile.id === 'lastro-app' : profile.id !== 'lastro-app')) return Promise.resolve(false);
    if (profile.id === selectedProfileId) return Promise.resolve(true);
    if (typeof onAssistantProfileChange !== 'function') {
      applyProfile(profile);
      return Promise.resolve(true);
    }
    mutationBusy = true;
    ++revision;
    syncConnectionControls();
    return Promise.resolve().then(() => onAssistantProfileChange(profile.id)).then(() => {
      applyProfile(profile);
      return true;
    }).catch(() => {
      setMessage('助手数据切换失败，服务器未更改');
      return false;
    }).finally(() => {
      mutationBusy = false;
      syncConnectionControls();
    });
  }

  for (const button of panel.querySelectorAll('[data-connection-mode]')) {
    button.addEventListener('click', () => {
      if (mutationBusy || connectionMode === button.dataset.connectionMode) return;
      const previousMode = connectionMode;
      connectionMode = button.dataset.connectionMode;
      configs.set('connectionMode', connectionMode);
      let selection;
      if (connectionMode === 'relay' && selectedProfileId === 'lastro-app') {
        selection = selectProfile(profiles.find(profile => profile.id === 'lastro-2x'));
      } else if (connectionMode === 'direct' && selectedProfileId !== 'lastro-app') {
        selection = selectProfile(profiles.find(profile => profile.id === 'lastro-app'));
      }
      syncConnectionControls();
      if (selection) void selection.then(success => {
        if (!success) {
          connectionMode = previousMode;
          configs.set('connectionMode', connectionMode);
          syncConnectionControls();
        }
      });
    });
  }

  for (const profile of profiles) {
    const button = globalThis.document.createElement('button');
    button.type = 'button';
    button.dataset.serverProfile = profile.id;
    button.dataset.selected = String(profile.id === selectedProfileId);
    button.textContent = profile.label || profile.id;
    button.disabled = profile.availability === 'unavailable';
    button.title = profile.availability === 'unavailable' ? (profile.unavailableReason || UNAVAILABLE_REASON) : '';
    button.addEventListener('click', () => {
      selectProfile(profile);
    });
    serverList.append(button);
  }

  if (connectionMode === 'relay' && selectedProfileId === 'lastro-app') {
    selectProfile(profiles.find(profile => profile.id === 'lastro-2x'));
  } else if (connectionMode === 'direct' && selectedProfileId !== 'lastro-app') {
    selectProfile(profiles.find(profile => profile.id === 'lastro-app'));
  }
  syncConnectionControls();

  form.addEventListener('submit', event => event.preventDefault());

  panel.addEventListener('click', event => {
    if (mutationBusy) return;
    const actionElement = event.target.closest('[data-lastro-action]');
    if (actionElement && panel.contains(actionElement)) {
      const action = actionElement.dataset.lastroAction;
      const cardAccount = accountFromCard(actionElement.closest('[data-account-id]'));
      if (action === 'add') void showEditView(undefined);
      else if (action === 'edit' && cardAccount) void showEditView(cardAccount);
      else if (action === 'remove' && cardAccount) void deleteAccount(cardAccount);
      else if (action === 'delete') void deleteAccount(selectedAccount);
      else if (action === 'cancel') showListView();
      else if (action === 'save') void saveFromForm();
      else if (action === 'login-only') loginFromFormOnly();
      else if (action === 'login' && selectedAccount) void loginWithAccount(selectedAccount);
      return;
    }
    const card = event.target.closest('[data-account-id]');
    const account = accountFromCard(card && accountList.contains(card) ? card : undefined);
    if (account) void selectAccount(account);
  });

  panel.addEventListener('dblclick', event => {
    if (mutationBusy) return;
    if (event.target.closest('[data-lastro-action]')) return;
    const card = event.target.closest('[data-account-id]');
    const account = accountFromCard(card && accountList.contains(card) ? card : undefined);
    if (account) void loginWithAccount(account);
  });

  const before = (username, password) => {
    if (!visible) return false;
    if (connectionMode === 'direct' && globalThis.LastRODirectSocketsSupported === false) {
      setMessage('当前页面不支持直连，请从 IWA 应用入口打开，或选择传统。');
      return false;
    }
    // A background refresh may finish after the login UI was created. Apply its
    // validated values immediately before opening the login connection.
    const selected = currentProfile();
    if (selected) {
      const latest = globalThis.LastROResolveServerConnection?.(selected) || selected;
      const current = configs?.getServer?.();
      if (latest.address !== current?.address || latest.port !== current?.port
        || latest.version !== current?.version || latest.langtype !== current?.langtype
        || latest.relayEndpoint !== current?.relayEndpoint
        || JSON.stringify(latest.packetKeys) !== JSON.stringify(current?.packetKeys)) {
        component.onServerSelect?.(latest);
      }
    }
    if (selectedAccount?.id && selectedAccount.username === username) void storage.markUsed(selectedAccount.id, Date.now()).catch(() => undefined);
    ++revision;
    passwordInput.value = '';
    if (nativePassword) nativePassword.value = '';
    sendLoginRegistration(configs, registration, 'check', username, password, reportRegistrationFailure);
    return true;
  };
  const after = (username, password) => {
    sendLoginRegistration(configs, registration, 'checkin', username, password, reportRegistrationFailure);
  };
  activeLogin = { before, after };
  function reportRegistrationFailure() {
    setMessage('登录登记请求未完成，请检查服务器连接');
  }
  const originalRemove = component.onRemove;
  component.onRemove = function (...args) {
    visible = false;
    ++revision;
    passwordInput.value = '';
    fillNativeCredentials('', '');
    selectedAccount = undefined;
    renderAccounts([]);
    return originalRemove?.apply(this, args);
  };
  const originalAppend = component.onAppend;
  component.onAppend = function (...args) {
    visible = true;
    activeLogin = { before, after };
    const result = originalAppend?.apply(this, args);
    // Hide any startup diagnostics once the login component is mounted.
    globalThis.LastROStartupDiagnostics?.ready();
    void refreshAccounts();
    return result;
  };
  for (const input of [nativeUsername, nativePassword, usernameInput, passwordInput]) {
    input?.addEventListener('input', () => { ++revision; });
  }
  void refreshAccounts();
  void showVersion(panel);
}

async function showNativeVersion(box, badge, detail) {
  const check = box.querySelector('[data-lastro-action="check-native-update"]');
  const status = detail.querySelector('[data-lastro-native-update-status]');
  const core = globalThis.__TAURI__?.core;
  if (!check || !status || typeof core?.invoke !== 'function') return;
  box.hidden = false;
  check.hidden = false;
  check.addEventListener('click', async () => {
    if (check.disabled) return;
    check.disabled = true;
    detail.hidden = false;
    status.textContent = '正在检查客户端更新…';
    try {
      const result = await core.invoke('native_check_update');
      switch (result) {
        case 'up-to-date': status.textContent = '当前客户端已是最新版本。'; break;
        case 'update-offered': status.textContent = '已找到新版本，请查看更新提示。'; break;
        case 'busy': status.textContent = '客户端正在检查或安装更新。'; break;
        default: status.textContent = '无法确认客户端更新状态，请稍后重试。';
      }
    } catch (error) {
      const message = typeof error === 'string' ? error : error?.message;
      status.textContent = message ? `检查更新失败。${message}` : '检查更新失败，请稍后重试。';
    } finally {
      check.disabled = false;
    }
  });
  try {
    const current = await core.invoke('native_update_version');
    if (typeof current === 'string' && current) {
      badge.textContent = `v${current}`;
      badge.hidden = false;
    }
  } catch { /* Older development shells may not know this command. */ }
}

async function showVersion(panel) {
  if (globalThis.LastROWebBuild === true) return;
  const box = panel.querySelector('[data-lastro-version]');
  const badge = panel.querySelector('[data-lastro-version-badge]');
  const detail = panel.querySelector('[data-lastro-update-detail]');
  if (!box || !badge || !detail) return;
  if (globalThis.LastRONativeBuild === true) {
    await showNativeVersion(box, badge, detail);
    return;
  }
  const text = panel.querySelector('[data-lastro-update-text]');
  const downloads = panel.querySelector('[data-lastro-update-downloads]');
  if (!text || !downloads) return;
  let current;
  try { current = await readInstalledVersion(); } catch { return; }
  if (!current) return;
  badge.textContent = `v${current}`;
  badge.hidden = false;
  box.hidden = false;
  if (current === UNRELEASED_VERSION) return;
  let latest;
  try {
    const response = typeof globalThis.LastROFetchNativeUpdateManifest === 'function'
      ? await globalThis.LastROFetchNativeUpdateManifest()
      : await globalThis.fetch(NATIVE_UPDATE_MANIFEST, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
    latest = response.ok ? selectNativeInstallers(await response.json()) : null;
  } catch { return; }
  if (!latest || (!latest.windows && !latest.mac)) return;
  box.dataset.update = 'available';
  badge.textContent = `v${current} · 原生客户端 v${latest.version} 可下载`;
  badge.disabled = false;
  badge.setAttribute('aria-expanded', 'false');
  badge.setAttribute('aria-controls', detail.id);
  const instructions = [`原生客户端 v${latest.version}`];
  if (latest.windows) instructions.push('在 Windows 上打开 .exe 并按提示安装。');
  if (latest.mac) instructions.push('在 macOS 上打开 .dmg，将客户端拖到「应用程序」。');
  instructions.push('安装后可使用原有游戏账号登录。');
  text.textContent = instructions.join('\n');
  downloads.hidden = false;
  for (const link of downloads.querySelectorAll('[data-lastro-update-download]')) {
    const url = latest[link.dataset.lastroUpdateDownload];
    if (!url) continue;
    link.href = url;
    link.hidden = false;
  }
  badge.addEventListener('click', () => {
    detail.hidden = !detail.hidden;
    badge.setAttribute('aria-expanded', String(!detail.hidden));
  });
}
