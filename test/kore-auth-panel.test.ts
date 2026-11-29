// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { createKoreWindow } from '../src/kore/kore-panel-window.mjs';

function mount(authorization: Record<string, unknown>, status = 'runtime-ready', degradedReason: string | null = null) {
  const listeners = new Set<(state: unknown) => void>();
  const host = {
    state: { status, degradedReason, worldReady: true, gameSessionId: 'game-1', authorization },
    beginLtsdLogin: vi.fn(async () => true),
    openLtsdApproval: vi.fn(() => true),
    cancelLtsdLogin: vi.fn(),
    logoutLtsd: vi.fn(async () => true),
    refreshConfiguration: vi.fn(async () => ({ status: 'loaded', cached: false })),
    retryAuthorization: vi.fn(async () => true),
    requestCharacterTransfer: vi.fn(async () => true),
    getAuthorizationDiagnostics: vi.fn(() => 'KoreEngine 诊断信息\n授权阶段: error'),
    onStateChange(listener: (state: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener); },
    sendCommandText: vi.fn(() => true),
  };
  const view = createKoreWindow({ page: window, host: host as never });
  window.document.body.append(view.element);
  return { host, view, notify() { for (const listener of listeners) listener(host.state); } };
}

test('a signed-out player sees LTSD login before gameplay controls', async () => {
  const { host, view } = mount({ phase: 'signed-out', user: null });

  expect(view.element.textContent).toContain('通过 LTSD.ro 登录');
  expect((view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(true);
  (view.element.querySelector('.kore-auth-primary') as HTMLButtonElement).click();
  expect(host.beginLtsdLogin).toHaveBeenCalledOnce();
  view.destroy();
});

test('a client without a bundled runtime explains the missing package after LTSD login', () => {
  const { view } = mount({ phase: 'waiting-character', user: { displayName: 'Fixture account' } }, 'absent');

  expect(view.element.textContent).toContain('当前客户端未包含 KoreEngine');
  expect(view.element.textContent).toContain('Fixture account');
  expect(view.element.textContent).not.toContain('等待 LastRO 角色');
  expect(view.element.textContent).toContain('复制错误信息');
  view.destroy();
});

test('an outdated native package reports its queue compatibility problem', () => {
  const { view } = mount({ phase: 'waiting-character', user: { displayName: 'Fixture account' } },
    'unavailable', 'plain-queues-unsupported');

  expect(view.element.textContent).toContain('当前 KE 包不支持普通队列');
  expect(view.element.textContent).not.toContain('等待 LastRO 角色');
  view.destroy();
});

test('device approval presents the matching code and opens the verified LTSD page', () => {
  const expiresAt = Date.now() + 60_000;
  const { host, view } = mount({ phase: 'awaiting-approval', userCode: 'BCDF-GHJK',
    verificationUriComplete: 'https://ltsd.ro/ke/device?code=BCDF-GHJK', expiresAt, interval: 5 });

  expect(view.element.querySelector('.kore-device-code')?.textContent).toBe('BCDF-GHJK');
  expect(view.element.querySelector('time.kore-device-expiry')?.getAttribute('datetime')).toBe(new Date(expiresAt).toISOString());
  (view.element.querySelector('.kore-auth-open') as HTMLButtonElement).click();
  expect(host.openLtsdApproval).toHaveBeenCalledOnce();
  view.destroy();
});

test('the device code can be copied from the approval step', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
  const { view } = mount({ phase: 'awaiting-approval', userCode: 'BCDF-GHJK', expiresAt: Date.now() + 60_000 });

  (view.element.querySelector('.kore-auth-copy') as HTMLButtonElement).click();
  await Promise.resolve();

  expect(writeText).toHaveBeenCalledWith('BCDF-GHJK');
  view.destroy();
});

test('profile absence leads to LTSD setup and cached fallback stays visibly marked', () => {
  const missing = mount({ phase: 'profile-missing', user: { displayName: 'Parker' }, error: 'KE_PROFILE_NOT_FOUND' });
  expect(missing.view.element.textContent).toContain('前往 LTSD 配置');
  expect((missing.view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(true);
  missing.view.destroy();

  const cached = mount({ phase: 'cache-fallback', user: { displayName: 'Parker' }, profileUpdatedAt: 1_800_000_000_000,
    error: 'KE_UNAVAILABLE' });
  expect(cached.view.element.textContent).toContain('本地缓存');
  expect(cached.view.element.textContent).toContain('KE_UNAVAILABLE');
  expect((cached.view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(true);
  cached.view.destroy();
});

test('normal Kore controls appear only after configuration reload is ready', () => {
  const { view } = mount({ phase: 'ready', user: { displayName: 'Parker' } });

  expect((view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(false);
  expect([...view.element.querySelectorAll('.kore-mode-button')].map(button => button.textContent)).toEqual(['自动', '半自动', '关闭']);
  view.destroy();
});

test('ready state keeps cached configuration provenance visible and can retry LTSD sync', () => {
  const { host, view } = mount({ phase: 'ready', configCached: true,
    profileUpdatedAt: 1_800_000_000_000, user: { displayName: 'Parker' } });

  expect((view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(false);
  expect(view.element.querySelector('.kore-config-source')?.textContent).toContain('本地缓存');
  (view.element.querySelector('.kore-config-retry') as HTMLButtonElement).click();
  expect(host.refreshConfiguration).toHaveBeenCalledOnce();
  view.destroy();
});

test('ready state offers one-click LTSD editing and sync-and-reload next to the config status', () => {
  const open = vi.fn();
  const { host, view } = mount({ phase: 'ready', profileUpdatedAt: 1_800_000_000_000, user: { displayName: 'Parker' } });
  (view.element.ownerDocument.defaultView as Window & { open: unknown }).open = open;

  expect(view.element.querySelector('.kore-config-source')?.textContent).toMatch(/^配置已同步 /);
  const edit = view.element.querySelector('.kore-config-edit') as HTMLButtonElement;
  const sync = view.element.querySelector('.kore-config-retry') as HTMLButtonElement;
  expect(edit.textContent).toContain('编辑配置');
  expect(sync.textContent).toBe('同步并重载');
  edit.click();
  expect(open).toHaveBeenCalledWith('https://ltsd.ro/ke', '_blank', 'noopener,noreferrer');
  sync.click();
  expect(host.refreshConfiguration).toHaveBeenCalledOnce();
  view.destroy();
});

test('a manual sync keeps the console visible and disables the sync button while it runs', () => {
  const { host, view, notify } = mount({ phase: 'ready', user: { displayName: 'Parker' } });
  host.state.authorization = { phase: 'loading-profile', user: { displayName: 'Parker' } };
  notify();

  expect((view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(false);
  const sync = view.element.querySelector('.kore-config-retry') as HTMLButtonElement;
  expect(sync.disabled).toBe(true);
  expect(sync.textContent).toBe('同步中…');
  view.destroy();
});

test('quota state lists active instances and retries start through Rust command text', () => {
  const { host, view } = mount({ phase: 'quota-exceeded', user: { displayName: 'Parker' }, error: 'KE_QUOTA_EXCEEDED',
    detail: { active_instances: [{ instance_id: 'instance-a', char_name: '旧角色', map_name: 'prontera' }, { instance_id: 'instance-b', char_name: '另一个', map_name: 'payon' }] } });

  expect(view.element.textContent).toContain('已使用 2 个实例额度');
  expect(view.element.textContent).not.toContain('同时运行的实例已达上限');
  expect(view.element.textContent).not.toContain('额度已用完');
  expect(view.element.textContent).toContain('旧角色');
  expect(view.element.textContent).toContain('prontera');
  expect(view.element.querySelector('.kore-onboarding')?.classList.contains('kore-onboarding-quota')).toBe(true);
  expect(view.element.querySelector('.kore-onboarding-steps')).not.toBeNull();
  expect(view.element.querySelector('.kore-onboarding-title')?.textContent).toBe('实例额度');
  expect(view.element.textContent).toContain('已使用 2 个实例额度');
  const open = vi.fn();
  (view.element.ownerDocument.defaultView as Window & { open: unknown }).open = open;
  (view.element.querySelector('.kore-quota-buy') as HTMLButtonElement).click();
  expect(open).toHaveBeenCalledWith('https://ltsd.ro/ke/buy', '_blank', 'noopener,noreferrer');
  const replace = view.element.querySelector('.kore-quota-replace') as HTMLButtonElement;
  expect(replace.disabled).toBe(true);
  (view.element.querySelector('input[name="kore-quota-instance"]') as HTMLInputElement).click();
  expect(replace.disabled).toBe(false);
  replace.click();

  expect(host.sendCommandText).toHaveBeenCalledWith('ai auto kick instance-a');
  view.destroy();
});

test('quota instances with an empty name fall back to a readable label', () => {
  const { view } = mount({ phase: 'quota-exceeded', user: { displayName: 'Parker' }, error: 'KE_QUOTA_EXCEEDED',
    detail: { active_instances: [{ instance_id: 'instance-a', char_name: '', map_name: null }] } });

  expect(view.element.querySelector('.kore-quota-instance-name')?.textContent).toBe('LastRO 角色');
  view.destroy();
});

test('quota state without a replaceable list says so once instead of repeating the instruction', () => {
  const { view } = mount({ phase: 'quota-exceeded', user: { displayName: 'Parker' }, error: 'KE_QUOTA_EXCEEDED', detail: null });

  expect(view.element.textContent).toContain('没有可替换的实例');
  expect(view.element.textContent).not.toContain('选择一个仍在运行的实例并替换');
  view.destroy();
});

test('an authorization error offers a retry alongside re-login and explains boot failures', () => {
  const { host, view } = mount({ phase: 'error', user: { displayName: 'Parker' }, error: 'boot-key-bundle-invalid' });

  expect(view.element.textContent).toContain('核心密钥无效');
  const retry = Array.from(view.element.querySelectorAll('button')).find(button => button.textContent === '重试') as HTMLButtonElement;
  retry.click();
  expect(host.retryAuthorization).toHaveBeenCalledOnce();
  expect(view.element.textContent).toContain('重新登录 LTSD');
  view.destroy();
});

const transferConflict = { phase: 'error', error: 'KE_CHARACTER_BOUND', user: { displayName: 'Parker' } };
const characterTransfer = { characterName: 'Alice', availableAt: 1_800_000_000_000, submitting: false, requestError: null };

test('the available transfer panel identifies the character and target LTSD account before the click', () => {
  const transfer = { ...characterTransfer, status: 'available' };
  const { host, view } = mount({ ...transferConflict, characterTransfer: transfer });

  expect(view.element.querySelector('.kore-onboarding-content')?.textContent).toContain('角色「Alice」');
  expect(view.element.querySelector('.kore-onboarding-content')?.textContent).toContain('LTSD 账号「Parker」');
  expect(host.requestCharacterTransfer).not.toHaveBeenCalled();

  const apply = Array.from(view.element.querySelectorAll('button')).find(button => button.textContent === '申请换绑');
  expect(apply).toBeDefined();
  apply?.click();
  expect(host.requestCharacterTransfer).toHaveBeenCalledWith(transfer);
  view.destroy();
});

test('a locked transfer panel names the available date and offers only a recheck for binding', () => {
  const { view } = mount({ ...transferConflict, characterTransfer: { ...characterTransfer, status: 'locked' } });
  const time = view.element.querySelector('time');

  expect(time?.getAttribute('datetime')).toBe(new Date(characterTransfer.availableAt).toISOString());
  expect(time?.textContent).toBe(new Date(characterTransfer.availableAt).toLocaleString());
  expect(view.element.textContent).not.toContain('申请换绑到');
  expect(Array.from(view.element.querySelectorAll('button')).map(button => button.textContent)).not.toContain('申请换绑');
  view.destroy();
});

test('pending transfer instructs the original account to approve and gives the applicant a recheck', () => {
  const transfer = { ...characterTransfer, status: 'pending' };
  const { host, view } = mount({ ...transferConflict, characterTransfer: transfer });

  expect(view.element.textContent).toMatch(/原 LTSD 账号.*KoreEngine → 我的 KE 配置（\/ke\/my）.*批准/u);
  const recheck = Array.from(view.element.querySelectorAll('button')).find(button => button.textContent === '重新检查');
  expect(recheck).toBeDefined();
  recheck?.click();
  expect(host.retryAuthorization).toHaveBeenCalledWith(transfer);
  expect(host.requestCharacterTransfer).not.toHaveBeenCalled();
  view.destroy();
});

test('an older LTSD bind conflict retains the existing guidance', () => {
  const { view } = mount(transferConflict);

  expect(view.element.textContent).toContain('用最初绑定这个角色的 LTSD 账号登录');
  expect(Array.from(view.element.querySelectorAll('button')).map(button => button.textContent)).not.toContain('申请换绑');
  view.destroy();
});

test('an account without the core module is told how to get it instead of seeing a generic rejection', () => {
  const { host, view } = mount({ phase: 'error', user: { displayName: 'Parker' }, error: 'KE_NOT_ENTITLED' });

  const text = view.element.textContent ?? '';
  expect(text).toContain('账号未开通核心功能');
  expect(text).toContain('确认邮箱已验证');
  expect(text).toContain('KE_NOT_ENTITLED');
  expect(text).not.toContain('LTSD 拒绝了请求');
  Array.from(view.element.querySelectorAll('button')).find(button => button.textContent === '重试')!.click();
  expect(host.retryAuthorization).toHaveBeenCalledOnce();
  view.destroy();
});

test('a stalled character bind can be retried and the license start keeps the console visible', () => {
  const waiting = mount({ phase: 'waiting-bind', user: { displayName: 'Parker' } });
  Array.from(waiting.view.element.querySelectorAll('button')).find(button => button.textContent === '重试')!.click();
  expect(waiting.host.retryAuthorization).toHaveBeenCalledOnce();
  waiting.view.destroy();

  const starting = mount({ phase: 'starting-license', user: { displayName: 'Parker' } });
  expect((starting.view.element.querySelector('.kore-runtime-view') as HTMLElement).hidden).toBe(false);
  starting.view.destroy();
});

test('an error is explained in plain language with fix steps, the raw code, and a button that copies diagnostics', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
  const { host, view } = mount({ phase: 'error', user: { displayName: 'Parker' }, error: 'boot-bind-unavailable' }, 'runtime-ready');

  expect(view.element.querySelector('.kore-error-title')?.textContent).toBe('连不上 LTSD');
  expect(view.element.querySelectorAll('.kore-error-steps li').length).toBeGreaterThanOrEqual(2);
  expect(view.element.querySelector('.kore-error-code')?.textContent).toBe('boot-bind-unavailable');
  (view.element.querySelector('.kore-auth-copy-error') as HTMLButtonElement).click();
  await Promise.resolve();

  expect(host.getAuthorizationDiagnostics).toHaveBeenCalled();
  expect(writeText).toHaveBeenCalledWith('KoreEngine 诊断信息\n授权阶段: error');
  view.destroy();
});

test('an unknown error code still produces a card with generic steps and the code', () => {
  const { view } = mount({ phase: 'error', user: { displayName: 'Parker' }, error: 'something-new-123' });

  expect(view.element.querySelector('.kore-error-title')?.textContent).toBe('连接未完成');
  expect(view.element.querySelector('.kore-error-code')?.textContent).toBe('something-new-123');
  expect(view.element.querySelectorAll('.kore-error-steps li').length).toBeGreaterThanOrEqual(2);
  view.destroy();
});

test('a stopped worker is reported even when the authorization phase carries no error, with a reload button', () => {
  const reload = vi.fn();
  const { view } = mount({ phase: 'binding-character', user: { displayName: 'Parker' } }, 'failed', 'runtime-not-initialized:heartbeatRequest');
  (window as unknown as { location: { reload: () => void } }).location = { ...window.location, reload } as never;

  expect(view.element.querySelector('.kore-error-title')?.textContent).toBe('KoreEngine 运行环境已停止');
  expect(view.element.querySelector('.kore-error-code')?.textContent).toBe('runtime-not-initialized:heartbeatRequest');
  expect(view.element.querySelector('.kore-auth-reload')).not.toBeNull();
  view.destroy();
});

test('a stalled step explains that nothing answered and offers retry and copy', () => {
  const { host, view } = mount({ phase: 'waiting-bind', user: { displayName: 'Parker' }, stalled: true });

  expect(view.element.querySelector('.kore-error-title')?.textContent).toBe('这一步花的时间比预期长');
  expect(view.element.querySelector('.kore-auth-copy-error')).not.toBeNull();
  Array.from(view.element.querySelectorAll('button')).find(button => button.textContent === '重试')!.click();
  expect(host.retryAuthorization).toHaveBeenCalledOnce();
  view.destroy();
});

test('an error before the core is open is shown on the bind step, not the config step', () => {
  const { view } = mount({ phase: 'error', user: { displayName: 'Parker' }, error: 'boot-key-bundle-invalid' }, 'starting');

  const states = Array.from(view.element.querySelectorAll('[data-state]')).map(node => (node as HTMLElement).dataset.state);
  expect(states.indexOf('current')).toBe(1);
  view.destroy();
});
