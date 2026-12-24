import { afterEach, expect, test, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createKoreIntegration, createKorePanel, formatKoreDiagnosticLine, formatKoreSections, loadKorePackage, validateKoreManifest } from '../src/kore/kore-integration.mjs';
import type { KoreLtsdResponse } from '../src/kore/kore-ltsd-client.mjs';
import { bridgeRecord, packageFixture, TestWorkerStub as FakeWorker } from './kore-fixture';

function pageFor(fixture: ReturnType<typeof packageFixture>) {
  return Object.assign(new EventTarget(), {
    location: { href: 'http://localhost/' }, fetch: fixture.fetch,
    indexedDB: new IDBFactory(), performance: { now: () => 10 }, crypto: globalThis.crypto, console: { log() {} },
  });
}

async function readyHost(capabilities: Record<string, unknown> = {}) {
  const fixture = packageFixture('lastro-20211103', {}, 2);
  const worker = new FakeWorker();
  const page = pageFor(fixture);
  const host = createKoreIntegration({ page, manifest: fixture.executable, createWorker: () => worker });
  await host.start();
  const init = worker.messages[0]!;
  worker.reply({ runtimeSessionId: init.runtimeSessionId, requestId: init.requestId, type: 'ready', packageId: fixture.manifest.packageId, worldReady: false, capabilities: { mapStream: true, ...capabilities } });
  return { fixture, worker, page, host };
}

test('ready runtime reports the package mode for the debug panel', async () => {
  const { host, fixture } = await readyHost();
  expect(host.state).toMatchObject({ status: 'runtime-ready', packageId: fixture.manifest.packageId, mode: 'debug' });
});

test('LTSD transport returns the raw response to the requesting Rust boot operation', async () => {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const bodyText = '{"key_bundles":{"core":{"ephemeral_public":"e","nonce":"n","ciphertext":"c","tag":"t"}}}';
  const ltsdClient = {
    hasToken: () => true,
    request: vi.fn(async () => ({ status: 200, ok: true, bodyText, body: { key_bundles: { core: {} } } })),
  };
  const host = createKoreIntegration({
    page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker, ltsdClient: ltsdClient as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;

  worker.reply({ runtimeSessionId, type: 'ltsdRequest', ltsdRequestId: 41, method: 'POST',
    endpoint: '/instances/bind', body: { instance_id: 'instance', aid: 11, cid: 22, nid: 33 } });
  await vi.waitFor(() => expect(ltsdClient.request).toHaveBeenCalledOnce());

  expect(ltsdClient.request).toHaveBeenCalledWith('POST', '/instances/bind', {
    body: { instance_id: 'instance', aid: 11, cid: 22, nid: 33 },
  });
  expect(worker.messages.at(-1)).toMatchObject({
    type: 'ltsdResponse', ltsdRequestId: 41, status: 200, body: bodyText,
  });
});

test('a rejected LTSD request logs the HTTP status and the server error code', async () => {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const bodyText = '{"error":{"code":"KE_INSTANCE_KICKED"}}';
  const ltsdClient = {
    hasToken: () => true,
    request: vi.fn(async () => ({ status: 409, ok: false, bodyText, body: { error: { code: 'KE_INSTANCE_KICKED' } } })),
  };
  const host = createKoreIntegration({
    page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker, ltsdClient: ltsdClient as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;

  worker.reply({ runtimeSessionId, type: 'ltsdRequest', ltsdRequestId: 42, method: 'POST',
    endpoint: '/instances/instance/heartbeat', body: { instance_id: 'instance' } });
  await vi.waitFor(() => expect(host.state.logs.some((entry: { text: string }) => entry.text.includes('-> HTTP 409'))).toBe(true));

  expect(host.state.logs.map((entry: { text: string }) => entry.text))
    .toContain('LTSD POST /instances/instance/heartbeat -> HTTP 409 KE_INSTANCE_KICKED');
});

test('character identity reaches boot without the Host making a bind API decision', async () => {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const ltsdClient = {
    hasToken: () => false,
    request: vi.fn(),
  };
  const host = createKoreIntegration({
    page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker, ltsdClient: ltsdClient as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const gameSessionId = host.beginGameSession(77, 'prontera.gat', {
    aid: 11, cid: 22, nid: 33, name: 'Test Character', baseLevel: 50, jobLevel: 20, jobId: 1, zeny: 123456,
  });
  expect(worker.messages.some(message => message.type === 'queue' && bridgeRecord(message).kind === 'gameSessionStarted')).toBe(false);
  worker.reply({ runtimeSessionId, type: 'bootReady', packageId: fixture.manifest.packageId,
    instanceId: 'instance', publicKey: 'public', buildId: 'build', buildHash: 'a'.repeat(64) });

  expect(gameSessionId).toBeTruthy();
  expect(worker.messages.find(message => message.type === 'bindCharacter')).toMatchObject({
    character: { aid: 11, cid: 22, nid: 33, name: 'Test Character', baseLevel: 50, jobLevel: 20, jobId: 1, mapName: 'prontera.gat' },
  });
  expect(ltsdClient.request).not.toHaveBeenCalled();

  worker.reply({ runtimeSessionId, requestId: worker.messages[0]!.requestId, type: 'ready', packageId: fixture.manifest.packageId, worldReady: false, capabilities: { mapStream: true } });
  expect(worker.messages.some(message => message.type === 'queue' && bridgeRecord(message).kind === 'gameSessionStarted'
    && bridgeRecord(message).gameSessionId === gameSessionId)).toBe(true);
  expect(worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'gameSessionStarted'))
    .toMatchObject({ record: { zeny: 123456 } });
});

test('an incomplete character identity surfaces an error instead of leaving the panel waiting', async () => {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const host = createKoreIntegration({
    page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker,
    ltsdClient: { hasToken: () => false, request: vi.fn() } as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'bootReady', packageId: fixture.manifest.packageId,
    instanceId: 'instance', publicKey: 'public', buildId: 'build', buildHash: 'a'.repeat(64) });

  host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22 });

  expect(worker.messages.some(message => message.type === 'bindCharacter')).toBe(false);
  expect(host.state.authorization).toMatchObject({ phase: 'error', error: 'character-identity-incomplete' });
});

async function signedInHost(withDevicePolling = false) {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const page = pageFor(fixture);
  if (withDevicePolling) Object.assign(page, { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) });
  const ltsdClient = {
    hasToken: () => true,
    getMe: vi.fn(async () => ({ ok: true, status: 200, user: { id: 'user-1', displayName: 'Parker' } })),
    request: vi.fn<() => Promise<KoreLtsdResponse>>(),
    beginDeviceAuthorization: vi.fn(async () => ({ userCode: 'BCDF-GHJK',
      verificationUriComplete: 'https://ltsd.ro/ke/device?code=BCDF-GHJK', expiresAt: Date.now() + 600_000, interval: 5 })),
    pollDeviceAuthorization: vi.fn(async () => ({ status: 'approved' })),
    revokeToken: vi.fn(async (): Promise<KoreLtsdResponse> => ({ status: 204, ok: true, body: null, bodyText: '' })),
    clearToken: vi.fn(),
  };
  const host = createKoreIntegration({
    page, manifest: fixture.executable, createWorker: () => worker, ltsdClient: ltsdClient as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  await vi.waitFor(() => expect(ltsdClient.getMe).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(host.state.authorization?.user).toBeTruthy());
  worker.reply({ runtimeSessionId, type: 'bootReady', packageId: fixture.manifest.packageId,
    instanceId: 'instance', publicKey: 'public', buildId: 'build', buildHash: 'a'.repeat(64) });
  return { fixture, worker, host, runtimeSessionId, ltsdClient };
}

const transferCharacter = { aid: 11, cid: 22, nid: 33, name: 'Alice' };
const transferAvailableAt = 1_800_000_000_000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function boundResponse(transfer_status?: 'locked' | 'available' | 'pending'): KoreLtsdResponse {
  const body = { error: { code: 'KE_CHARACTER_BOUND', action: JSON.stringify({
    bound_at: 1_797_408_000_000,
    ...(transfer_status === undefined ? {} : { transfer_status, transfer_available_at: transferAvailableAt }),
  }) } };
  return { status: 409, ok: false, body, bodyText: JSON.stringify(body) };
}

function sendCharacterBind({ worker, runtimeSessionId }: Awaited<ReturnType<typeof signedInHost>>,
  id = 80, character = transferCharacter) {
  const { aid, cid, nid, name } = character;
  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'binding-character' });
  worker.reply({ runtimeSessionId, type: 'ltsdRequest', ltsdRequestId: id, method: 'POST', endpoint: '/instances/bind',
    body: { instance_id: 'instance', ke_pub: 'public', build_hash: 'a'.repeat(64), aid, cid, nid, char_name: name } });
}

async function receiveCharacterBind({ worker, runtimeSessionId }: Awaited<ReturnType<typeof signedInHost>>, id = 80) {
  const find = () => worker.messages.find(message => message.type === 'ltsdResponse' && message.ltsdRequestId === id);
  await vi.waitFor(() => expect(find()).toBeDefined());
  return { ...find()!, runtimeSessionId };
}

test.each(['locked', 'available', 'pending'] as const)('an ordinary bind shows %s transfer state and keeps the raw worker reply', async status => {
  const ctx = await signedInHost();
  const { host, ltsdClient } = ctx;
  const conflict = boundResponse(status);
  ltsdClient.request.mockResolvedValueOnce(conflict);
  host.beginGameSession(11, 'prontera.gat', transferCharacter);

  sendCharacterBind(ctx);
  expect(await receiveCharacterBind(ctx)).toMatchObject({ status: 409, body: conflict.bodyText });

  expect(host.state.authorization?.characterTransfer).toMatchObject({ status, characterName: 'Alice', availableAt: transferAvailableAt });
  expect(ltsdClient.request).toHaveBeenCalledOnce();
});

test('legacy bind conflicts remain available to the worker without enabling the transfer action', async () => {
  const ctx = await signedInHost();
  const { host, worker, ltsdClient } = ctx;
  ltsdClient.request.mockResolvedValueOnce(boundResponse());
  host.beginGameSession(11, 'prontera.gat', transferCharacter);
  sendCharacterBind(ctx);
  const reply = await receiveCharacterBind(ctx);
  worker.reply({ runtimeSessionId: reply.runtimeSessionId, requestId: reply.requestId,
    type: 'authorizationStatus', phase: 'error', error: 'KE_CHARACTER_BOUND' });

  expect(host.state.authorization).toMatchObject({ error: 'KE_CHARACTER_BOUND', characterTransfer: null });
  expect(ltsdClient.request).toHaveBeenCalledOnce();
});

test('an explicit transfer action submits the current identity once and shows pending approval', async () => {
  const ctx = await signedInHost();
  const { host, ltsdClient } = ctx;
  ltsdClient.request.mockResolvedValueOnce(boundResponse('available'));
  host.beginGameSession(11, 'prontera.gat', transferCharacter);
  sendCharacterBind(ctx);
  await receiveCharacterBind(ctx);
  const transfer = host.state.authorization?.characterTransfer;
  expect(transfer?.status).toBe('available');

  const pending = deferred<KoreLtsdResponse>();
  ltsdClient.request.mockReturnValueOnce(pending.promise);
  const submitting = host.requestCharacterTransfer(transfer!);
  expect(host.state.authorization?.characterTransfer?.submitting).toBe(true);
  expect(await host.requestCharacterTransfer(transfer!)).toBe(false);
  pending.resolve({ status: 200, ok: true, body: { id: 42, status: 'pending' }, bodyText: '{"id":42,"status":"pending"}' });

  expect(await submitting).toBe(true);
  expect(ltsdClient.request).toHaveBeenCalledTimes(2);
  expect(ltsdClient.request).toHaveBeenLastCalledWith('POST', '/character-transfer-requests',
    { authenticated: true, requireCurrentAccount: true, body: { aid: 11, cid: 22, nid: 33 } });
  expect(host.state.authorization?.characterTransfer).toMatchObject({ status: 'pending', submitting: false });
});

test('rechecking pending approval sends another ordinary bind after the core is loaded', async () => {
  const ctx = await signedInHost();
  const { fixture, host, worker, runtimeSessionId, ltsdClient } = ctx;
  worker.reply({ runtimeSessionId, type: 'ready', packageId: fixture.manifest.packageId, capabilities: { mapStream: true } });
  ltsdClient.request.mockResolvedValueOnce(boundResponse('pending'));
  host.beginGameSession(11, 'prontera.gat', transferCharacter);
  sendCharacterBind(ctx);
  await receiveCharacterBind(ctx);
  const before = worker.messages.filter(message => message.type === 'bindCharacter').length;

  expect(await host.retryAuthorization()).toBe(true);
  expect(worker.messages.filter(message => message.type === 'bindCharacter')).toHaveLength(before + 1);
  expect(ltsdClient.request).toHaveBeenCalledOnce();

  ltsdClient.request.mockResolvedValueOnce({ status: 200, ok: true, body: {}, bodyText: '{}' });
  sendCharacterBind(ctx, 81);
  expect(await receiveCharacterBind(ctx, 81)).toMatchObject({ status: 200, body: '{}' });
  expect(host.state.authorization?.characterTransfer).toBeNull();
  expect(ltsdClient.request).toHaveBeenCalledTimes(2);
});

test('a bind reply and its worker authorization status cannot overwrite a newly selected character', async () => {
  const ctx = await signedInHost();
  const { host, worker, ltsdClient } = ctx;
  const response = deferred<KoreLtsdResponse>();
  ltsdClient.request.mockReturnValueOnce(response.promise);
  host.beginGameSession(11, 'prontera.gat', transferCharacter);
  sendCharacterBind(ctx);

  host.beginGameSession(44, 'payon.gat', { aid: 44, cid: 55, nid: 33, name: 'Bob' });
  response.resolve(boundResponse('available'));
  const reply = await receiveCharacterBind(ctx);
  worker.reply({ runtimeSessionId: reply.runtimeSessionId, requestId: reply.requestId,
    type: 'authorizationStatus', phase: 'error', error: 'KE_CHARACTER_BOUND' });

  expect(host.state.authorization).toMatchObject({ error: null, characterTransfer: null });
  expect(ltsdClient.request).toHaveBeenCalledOnce();
});

test.each(['character change', 'LTSD sign-out', 'runtime disposal'] as const)('an in-flight transfer reply is ignored after %s', async change => {
  const ctx = await signedInHost();
  const { host, ltsdClient } = ctx;
  ltsdClient.request.mockResolvedValueOnce(boundResponse('available'));
  host.beginGameSession(11, 'prontera.gat', transferCharacter);
  sendCharacterBind(ctx);
  await receiveCharacterBind(ctx);
  const transfer = host.state.authorization?.characterTransfer;
  expect(transfer?.status).toBe('available');
  const response = deferred<KoreLtsdResponse>();
  ltsdClient.request.mockReturnValueOnce(response.promise);
  const submission = host.requestCharacterTransfer(transfer!);

  const revoke = deferred<KoreLtsdResponse>();
  let signingOut: Promise<boolean> | undefined;
  if (change === 'LTSD sign-out') {
    ltsdClient.revokeToken.mockReturnValueOnce(revoke.promise);
    signingOut = host.logoutLtsd();
  } else if (change === 'runtime disposal') {
    host.dispose();
  } else {
    host.beginGameSession(44, 'payon.gat', { aid: 44, cid: 55, nid: 33, name: 'Bob' });
  }
  response.resolve({ status: 200, ok: true, body: { id: 42, status: 'pending' }, bodyText: '{"id":42,"status":"pending"}' });

  expect(await submission).toBe(false);
  expect(host.state.authorization?.characterTransfer).toBeNull();
  revoke.resolve({ status: 204, ok: true, body: null, bodyText: '' });
  await signingOut;
});

test('a previous account reply cannot change the authorization view after LTSD account replacement', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const ctx = await signedInHost(true);
    const { host, worker, ltsdClient } = ctx;
    const response = deferred<KoreLtsdResponse>();
    ltsdClient.request.mockReturnValueOnce(response.promise);
    host.beginGameSession(11, 'prontera.gat', transferCharacter);
    sendCharacterBind(ctx);
    ltsdClient.getMe.mockResolvedValueOnce({ ok: true, status: 200, user: { id: 'user-2', displayName: 'Beryl' } });
    expect(await host.beginLtsdLogin()).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(host.state.authorization?.user?.displayName).toBe('Beryl');

    response.resolve(boundResponse('available'));
    const reply = await receiveCharacterBind(ctx);
    worker.reply({ runtimeSessionId: reply.runtimeSessionId, requestId: reply.requestId,
      type: 'authorizationStatus', phase: 'error', error: 'KE_CHARACTER_BOUND' });

    expect(host.state.authorization).toMatchObject({ user: { id: 'user-2' }, phase: 'waiting-bind', characterTransfer: null, error: null });
    host.dispose();
  } finally {
    vi.useRealTimers();
  }
});

test('a worker fault during authorization surfaces its reason instead of leaving the panel waiting', async () => {
  const { worker, host, runtimeSessionId } = await signedInHost();
  host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22, nid: 33 });
  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'binding-character' });

  worker.reply({ runtimeSessionId, type: 'fault', code: 'runtime-fault', message: 'boot-key-bundle-invalid', retryable: false });

  expect(host.state.authorization).toMatchObject({ phase: 'error', error: 'boot-key-bundle-invalid' });
});

test('retrying authorization sends the character to boot again', async () => {
  const { worker, host, runtimeSessionId } = await signedInHost();
  host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22, nid: 33 });
  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'error', error: 'boot-bind-unavailable' });
  const sentBefore = worker.messages.filter(message => message.type === 'bindCharacter').length;

  expect(await host.retryAuthorization()).toBe(true);

  expect(worker.messages.filter(message => message.type === 'bindCharacter')).toHaveLength(sentBefore + 1);
  expect(host.state.authorization).toMatchObject({ phase: 'waiting-bind', error: null });
});

test('leaving the game returns a signed-in panel to waiting for a character', async () => {
  const { worker, host, runtimeSessionId } = await signedInHost();
  host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22, nid: 33 });
  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'ready' });

  host.endGameSession();

  expect(host.state.authorization).toMatchObject({ phase: 'waiting-character', error: null });
});

test('authorization phase changes are written to the KoreEngine console with their error code', async () => {
  const { worker, host, runtimeSessionId } = await signedInHost();
  host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22, nid: 33 });

  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'error', error: 'boot-bind-unavailable' });

  const entry = host.state.logs.find(log => log.text.includes('-> error (boot-bind-unavailable)'));
  expect(entry).toMatchObject({ level: 'error' });
});

test('a worker fault is logged with the message type that caused it, and manual retry rebuilds the worker', async () => {
  const { worker, host, runtimeSessionId } = await signedInHost();
  worker.reply({ runtimeSessionId, type: 'fault', code: 'runtime-fault', message: 'runtime-not-initialized:heartbeatRequest',
    messageType: 'heartbeatRequest', stack: 'Error: boom', retryable: false });

  expect(host.state.logs.some(log => log.text.includes('worker fault') && log.text.includes('"heartbeatRequest"'))).toBe(true);
  expect(host.state.status).toBe('failed');
  expect(await host.retryAuthorization()).toBe(true);
  expect(host.state.status).toBe('restarting');
  host.dispose();
});

test('a bind step that never answers is flagged after the stall timeout with the context needed to debug it', async () => {
  vi.useFakeTimers();
  try {
    const fixture = packageFixture();
    const worker = new FakeWorker();
    const page = Object.assign(pageFor(fixture), { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) });
    const host = createKoreIntegration({
      page, manifest: fixture.executable, createWorker: () => worker,
      ltsdClient: { hasToken: () => true, getMe: vi.fn(async () => ({ ok: true, status: 200, user: { id: 'user-1' } })), request: vi.fn() } as never,
    });
    await host.start();
    await vi.advanceTimersByTimeAsync(0);
    const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
    worker.reply({ runtimeSessionId, type: 'bootReady', packageId: fixture.manifest.packageId,
      instanceId: 'instance-x', publicKey: 'public', buildId: 'build-7', buildHash: 'a'.repeat(64) });
    host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22, nid: 33 });
    worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'binding-character' });
    expect(host.state.authorization?.stalled).toBe(false);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(host.state.authorization).toMatchObject({ phase: 'binding-character', stalled: true });
    expect(host.state.logs.some(log => log.level === 'warn' && log.text.includes('stalled in "binding-character"') && log.text.includes('aid=11 cid=22 nid=33'))).toBe(true);
    const report = host.getAuthorizationDiagnostics();
    expect(report).toContain('授权阶段: binding-character（长时间无响应）');
    expect(report).toContain('实例: instance-x');
    expect(report).toContain('构建: build-7');
    expect(report).toContain('aid=11 cid=22 nid=33');
    expect(report).not.toMatch(/token|Bearer/i);
  } finally {
    vi.useRealTimers();
  }
});

test('a verified LTSD account is made available to boot after its session is ready', async () => {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const ltsdClient = {
    hasToken: () => true,
    getMe: vi.fn(async () => ({ ok: true, status: 200, user: { id: 'user-1', displayName: 'Parker' } })),
    request: vi.fn(),
  };
  const host = createKoreIntegration({
    page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker, ltsdClient: ltsdClient as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  await vi.waitFor(() => expect(ltsdClient.getMe).toHaveBeenCalledOnce());
  worker.reply({ runtimeSessionId, type: 'bootReady', packageId: fixture.manifest.packageId,
    instanceId: 'instance', publicKey: 'public', buildId: 'build', buildHash: 'a'.repeat(64) });

  expect(worker.messages.some(message => message.type === 'authorizationAvailable')).toBe(true);
  expect(ltsdClient.request).not.toHaveBeenCalled();
});

test('Rust quota details are forwarded to the authorization panel without Host interpretation', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const detail = { active_instances: [{ instance_id: 'instance-a', char_name: '旧角色', map_name: 'prontera' }] };

  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'quota-exceeded',
    error: 'KE_QUOTA_EXCEEDED', detail });

  expect(host.state.authorization).toMatchObject({ phase: 'quota-exceeded', error: 'KE_QUOTA_EXCEEDED', detail });
});

test('boot profile status refreshes LTSD configuration through the existing Host transport', async () => {
  const fixture = packageFixture();
  const worker = new FakeWorker();
  const files = Object.fromEntries(['config.txt', 'mon_control.txt', 'timeouts.txt', 'pickupitems.txt', 'items_control.txt']
    .map(fileName => [fileName, `${fileName}\n`]));
  const ltsdClient = {
    hasToken: () => true,
    getMe: vi.fn(async () => ({ ok: true, status: 200, user: { id: 'user-1', displayName: 'Parker' } })),
    request: vi.fn(async () => ({ ok: true, status: 200, bodyText: JSON.stringify({ files }), body: { files } })),
  };
  const host = createKoreIntegration({
    page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker, ltsdClient: ltsdClient as never,
  });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22, nid: 33, name: 'Test Character' });
  await vi.waitFor(() => expect(ltsdClient.getMe).toHaveBeenCalledOnce());
  worker.reply({ runtimeSessionId, type: 'ready', packageId: fixture.manifest.packageId, worldReady: false, capabilities: { mapStream: true } });
  worker.reply({ runtimeSessionId, type: 'authorizationStatus', phase: 'loading-profile' });
  await vi.waitFor(() => expect(ltsdClient.request).toHaveBeenCalledWith('GET', expect.stringContaining('/profiles/active?')));
  await vi.waitFor(() => expect(worker.messages.some(message => message.type === 'queue' && bridgeRecord(message).kind === 'command'
    && bridgeRecord(message).command === 'reload all')).toBe(true));
});

test('rust disconnect intents reach the host socket hook', async () => {
  const { worker, page } = await readyHost();
  const disconnect = vi.fn(() => true);
  Object.assign(page, { KoreEngineDisconnect: disconnect });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'disconnect', reason: 'useSelf_item: 501 is empty (dcOnEmpty)' }] });
  expect(disconnect).toHaveBeenCalledWith('useSelf_item: 501 is empty (dcOnEmpty)');
  worker.reply({ runtimeSessionId, type: 'disconnect', reason: 'getAuto: 501 out of stock (dcOnEmpty)' });
  expect(disconnect).toHaveBeenLastCalledWith('getAuto: 501 out of stock (dcOnEmpty)');
});

test('private airship actions preserve coordinate transfers and reject partial coordinates', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const connectionGeneration = host.beginMapConnection();
  const action = {
    requestId: 9002, runtimeSessionId, gameSessionId, connectionGeneration, controlGeneration: 0,
    taskIntentGeneration: 1, type: 'PrivateAirship', destinationId: 'prontera', expectedMap: 'prontera',
  };
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action: { ...action, x: 146, y: 89 } }] });
  expect(native).toHaveBeenCalledWith(expect.objectContaining({ type: 'PrivateAirship', x: 146, y: 89 }));

  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action: { ...action, requestId: 9003, x: 146 } }] });
  expect(native).toHaveBeenCalledTimes(1);
});

test('package validation accepts bridge v2 and rejects incompatible profiles', async () => {
  const fixture = packageFixture('lastro-20211103', {}, 2);
  await expect(validateKoreManifest(fixture.manifest)).resolves.toMatchObject({ schedulerCapabilities: ['fourQueues', 'oneShotDeadline', 'residentExecutor'] });
  await expect(validateKoreManifest(packageFixture('lastro-20211103', {}, 1).manifest)).rejects.toThrow('incompatible-package');
  await expect(validateKoreManifest({ ...fixture.manifest, profile: 'unknown' })).rejects.toThrow('incompatible-package');
  await expect(loadKorePackage({ page: pageFor(fixture), manifest: fixture.executable })).resolves.toBeTruthy();
});

test('absent package leaves the client independent', async () => {
  const host = createKoreIntegration({ page: { location: { href: 'http://localhost/' }, fetch: () => { throw Error('unexpected'); } }, manifest: { files: [] } });
  await host.start();
  expect(host.state.status).toBe('absent');
});

test('bootstrap and game data remain raw bridge transport', async () => {
  const { host, worker } = await readyHost();
  const gameId = host.beginGameSession(77, 'prontera.gat', { aid: 11, cid: 22 });
  const generation = host.beginMapConnection();
  expect(gameId).toBeTruthy();
  expect(generation).toBe(1);
  const lifecycle = worker.messages.filter(message => message.type === 'queue').map(message => bridgeRecord(message).kind);
  expect(lifecycle).toEqual(['gameSessionStarted', 'mapConnectionStarted']);
  expect(host.mirrorMapData(generation!, new Uint8Array([0x73, 0x00]))).toBe(true);
  const gameRecord = worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'gameData');
  expect(bridgeRecord(gameRecord!).bytes).toBeInstanceOf(Uint8Array);
  expect(bridgeRecord(gameRecord!).context).toMatchObject({ gameSessionId: gameId, connectionGeneration: generation });
  expect(bridgeRecord(worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'mapConnectionStarted')!))
    .toMatchObject({ mapName: 'prontera.gat', serverFieldsFolder: 'EP15.1', resourceCycle: 1 });
});

test('relay replay keeps its game stream and sends ordered watermarks to a capable worker', async () => {
  const { host, worker } = await readyHost({ networkStateVersion: 1 });
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const connectionGeneration = host.beginMapConnection()!;
  const recovering = { phase: 'recovering', protocol: 'resume', endpoint: 'ignored', pendingFrames: 2 } as const;
  expect(host.mirrorMapData(connectionGeneration, new Uint8Array([0x73, 0]))).toBe(true);
  expect(host.setRelayNetworkState(connectionGeneration, { phase: 'reconnecting', protocol: 'resume' })).toBe(true);
  expect(host.setRelayNetworkState(connectionGeneration, recovering)).toBe(true);
  expect(host.state.connectionNetworkState).toEqual({ phase: 'recovering', protocol: 'resume' });
  expect(host.mirrorMapData(connectionGeneration, new Uint8Array([1, 2, 3]))).toBe(true);
  expect(host.setRelayNetworkState(connectionGeneration, { phase: 'connected', protocol: 'resume' })).toBe(true);
  const records = worker.messages.filter(message => message.type === 'queue').map(bridgeRecord);
  expect(records.slice(2)).toMatchObject([
    { kind: 'gameData', sequence: 0, byteOffset: 0 },
    { kind: 'connectionNetworkState', version: 1, phase: 'reconnecting', protocol: 'resume', nextGameSequence: 1, nextGameByteOffset: 2 },
    { kind: 'connectionNetworkState', version: 1, phase: 'recovering', protocol: 'resume', nextGameSequence: 1, nextGameByteOffset: 2 },
    { kind: 'gameData', sequence: 1, byteOffset: 2 },
    { kind: 'connectionNetworkState', version: 1, phase: 'connected', protocol: 'resume', nextGameSequence: 2, nextGameByteOffset: 5 },
  ]);
  for (const record of records.slice(2)) {
    expect(record.context).toMatchObject({ gameSessionId, connectionGeneration });
    expect(record).not.toHaveProperty('endpoint');
    expect(record).not.toHaveProperty('pendingFrames');
  }
});

test.each([undefined, 1])('client packets follow the negotiated connection and bridge order (%s)', async version => {
  const { host, worker } = await readyHost({ clientPacketObservationVersion: version });
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection({ clientPacketObservation: true })!;
  const raw = Uint8Array.from([0x38, 4, 5, 0, 0xeb, 7, 77, 0, 0, 0]);
  expect(host.mirrorClientPacket(generation, 1, raw, 9)).toBe(version === 1);
  host.mirrorMapData(generation, Uint8Array.from([0xad, 1, 8, 0, 0xb1, 0x31, 0, 0]));
  const records = worker.messages.filter(message => message.type === 'queue').map(bridgeRecord);
  const observed = records.filter(record => record.kind === 'clientPacketObservationStarted' || record.kind === 'clientPacketObserved');
  expect(observed).toHaveLength(version === 1 ? 2 : 0);
  if (version === 1) {
    expect(observed[0]).toMatchObject({ kind: 'clientPacketObservationStarted', connectionGeneration: generation, version: 1 });
    expect(observed[1]).toMatchObject({ kind: 'clientPacketObserved', clientPacketSequence: 1, bytes: raw, requestId: 9 });
    const kinds = records.map(record => record.kind);
    expect(kinds.indexOf('mapConnectionStarted')).toBeLessThan(kinds.indexOf('clientPacketObservationStarted'));
    expect(kinds.indexOf('clientPacketObserved')).toBeLessThan(kinds.indexOf('gameData'));
  }
  host.beginMapConnection();
  expect(host.mirrorClientPacket(generation, 2, raw)).toBe(false);
});

test.each([undefined, 1])('the first socket is observed from byte zero while the core waits on character binding (%s)', async version => {
  const fixture = packageFixture('lastro-20211103', {}, 2);
  const worker = new FakeWorker();
  const host = createKoreIntegration({ page: pageFor(fixture), manifest: fixture.executable, createWorker: () => worker });
  await host.start();
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection({ clientPacketObservation: true })!;
  const raw = Uint8Array.from([0x38, 4, 5, 0, 0xeb, 7, 77, 0, 0, 0]);
  expect(host.mirrorClientPacket(generation, 1, raw)).toBe(true);
  host.mirrorMapData(generation, Uint8Array.from([0xad, 1, 8, 0, 0xb1, 0x31, 0, 0]));
  expect(worker.messages.some(message => message.type === 'queue')).toBe(false);

  const init = worker.messages[0]!;
  worker.reply({ runtimeSessionId: init.runtimeSessionId, type: 'ready', packageId: fixture.manifest.packageId,
    worldReady: false, capabilities: { mapStream: true, clientPacketObservationVersion: version } });
  const kinds = worker.messages.filter(message => message.type === 'queue').map(message => bridgeRecord(message).kind);
  expect(kinds).toEqual(version === 1
    ? ['gameSessionStarted', 'mapConnectionStarted', 'clientPacketObservationStarted', 'clientPacketObserved', 'gameData']
    : ['gameSessionStarted', 'mapConnectionStarted', 'gameData']);
});

test('a v1 network-state worker can act and report world readiness without replay acknowledgements', async () => {
  const { host, worker, page } = await readyHost({ networkStateVersion: 1 });
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const connectionGeneration = host.beginMapConnection()!;
  const send = (requestId: number) => worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'status', worldReady: true, streamStatus: 'world-ready' },
    { kind: 'action', action: { requestId, runtimeSessionId, gameSessionId, connectionGeneration,
      controlGeneration: 0, taskIntentGeneration: 1, type: 'Attack', targetGid: 7 } },
  ] });

  host.setRelayNetworkState(connectionGeneration, { phase: 'connected', protocol: 'resume' });
  send(1);
  expect(host.state.worldReady).toBe(true);
  expect(native).toHaveBeenCalledOnce();

  host.setRelayNetworkState(connectionGeneration, { phase: 'recovering', protocol: 'resume' });
  send(2);
  expect(host.state.worldReady).toBe(false);
  expect(native).toHaveBeenCalledOnce();

  host.setRelayNetworkState(connectionGeneration, { phase: 'connected', protocol: 'resume' });
  send(3);
  expect(host.state.worldReady).toBe(true);
  expect(native.mock.calls).toEqual([
    [expect.objectContaining({ requestId: 1 })], [expect.objectContaining({ requestId: 3 })],
  ]);
});

test.each([undefined, 1, 2])('relay recovery rejects actions before native packet creation (worker capability %s)', async networkStateVersion => {
  const { host, worker, page } = await readyHost(networkStateVersion === undefined ? {} : { networkStateVersion });
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const connectionGeneration = host.beginMapConnection()!;
  const sendAction = (requestId: number) => worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action: {
    requestId, runtimeSessionId, gameSessionId, connectionGeneration, controlGeneration: 0, taskIntentGeneration: 1,
    type: 'Attack', targetGid: 7,
  } }] });
  host.setRelayNetworkState(connectionGeneration, { phase: 'reconnecting', protocol: 'resume' });
  sendAction(1);
  host.setRelayNetworkState(connectionGeneration, { phase: 'recovering', protocol: 'resume' });
  sendAction(2);
  expect(native).not.toHaveBeenCalled();
  host.setRelayNetworkState(connectionGeneration, { phase: 'connected', protocol: 'resume' });
  expect(native).not.toHaveBeenCalled();
  sendAction(3);
  expect(native).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ requestId: 3 }));
  const records = worker.messages.filter(message => message.type === 'queue').map(bridgeRecord);
  expect(records.filter(record => record.kind === 'actionResult')).toMatchObject([
    { requestId: 1, accepted: false, reason: 'native-action-rejected' },
    { requestId: 2, accepted: false, reason: 'native-action-rejected' },
    { requestId: 3, accepted: true, reason: null },
  ]);
  expect(records.filter(record => record.kind === 'connectionNetworkState')).toHaveLength(networkStateVersion === 1 ? 3 : 0);
});

test('only an action stamped after the latest applied recovery marker may cross the resumed connection', async () => {
  const { host, worker, page } = await readyHost({ networkStateVersion: 1, gameDataBatchVersion: 1 });
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const connectionGeneration = host.beginMapConnection()!;
  const connected = () => {
    host.setRelayNetworkState(connectionGeneration, { phase: 'connected', protocol: 'resume' });
    return worker.messages.filter(message => message.record?.kind === 'connectionNetworkState').at(-1)!;
  };
  const first = connected();
  host.setRelayNetworkState(connectionGeneration, { phase: 'reconnecting', protocol: 'resume' });
  const second = connected();
  const send = (requestId: number, networkStateBridgeSequence?: unknown) => worker.reply({
    runtimeSessionId, type: 'actionRequest', action: {
      requestId, runtimeSessionId, gameSessionId, connectionGeneration, controlGeneration: 0, taskIntentGeneration: 1,
      networkStateBridgeSequence, type: 'Attack', targetGid: 7,
    },
  });
  // Admission acknowledges queuing only. It cannot certify replay consumption.
  worker.reply({ runtimeSessionId, type: 'eventAccepted', requestId: second.requestId, result: { kind: 'accepted' } });
  send(1);
  send(2, first.record?.bridgeSequence);
  expect(native).not.toHaveBeenCalled();
  send(3, second.record?.bridgeSequence);
  expect(native).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ requestId: 3 }));
});

test('a late world-ready status cannot clear relay recovery before Rust applies the current watermark', async () => {
  const { host, worker } = await readyHost({ networkStateVersion: 1, gameDataBatchVersion: 1 });
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection()!;
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const publishReady = () => worker.reply({
    runtimeSessionId, type: 'outputs', outputs: [{ kind: 'status', worldReady: true, streamStatus: 'world-ready' }],
  });
  publishReady();
  expect(host.state.worldReady).toBe(true);

  host.setRelayNetworkState(generation, { phase: 'reconnecting', protocol: 'resume' });
  expect(host.state.worldReady).toBe(false);
  publishReady();
  expect(host.state.worldReady).toBe(false);

  host.setRelayNetworkState(generation, { phase: 'connected', protocol: 'resume' });
  const marker = worker.messages.filter(message => message.record?.kind === 'connectionNetworkState').at(-1)!;
  worker.reply({ runtimeSessionId, type: 'eventAccepted', requestId: marker.requestId, result: { kind: 'accepted' } });
  publishReady();
  expect(host.state.worldReady).toBe(false);
  worker.reply({ ...marker.record!.context, type: 'connectionNetworkStateApplied', phase: 'connected' });
  expect(host.state.worldReady).toBe(false);
  publishReady();
  expect(host.state.worldReady).toBe(true);
});

test('new map and character sessions ignore relay state from older map generations', async () => {
  const { host } = await readyHost({ networkStateVersion: 1 });
  host.beginGameSession(77, 'prontera.gat');
  const first = host.beginMapConnection()!;
  const recovering = { phase: 'recovering', protocol: 'resume' } as const;
  expect(host.setRelayNetworkState(first, recovering)).toBe(true);
  const second = host.beginMapConnection()!;
  expect(host.state.connectionNetworkState).toBeNull();
  expect(host.setRelayNetworkState(first, recovering)).toBe(false);
  expect(host.setRelayNetworkState(second, recovering)).toBe(true);
  host.endGameSession();
  expect(host.state.connectionNetworkState).toBeNull();
  host.beginGameSession(88, 'payon.gat');
  const third = host.beginMapConnection()!;
  expect(host.setRelayNetworkState(first, recovering)).toBe(false);
  expect(host.setRelayNetworkState(second, recovering)).toBe(false);
  expect(host.state.connectionNetworkState).toBeNull();
  expect(host.setRelayNetworkState(third, { phase: 'connected', protocol: 'legacy' })).toBe(true);
});

test.each([false, true])('relay rejects an action queued before recovery or map replacement (replacement=%s)', async replacement => {
  const { host, worker, page } = await readyHost({ networkStateVersion: 1, gameDataBatchVersion: 1 });
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const previous = host.beginMapConnection()!;
  host.setRelayNetworkState(previous, { phase: 'reconnecting', protocol: 'resume' });
  host.setRelayNetworkState(previous, { phase: 'recovering', protocol: 'resume' });
  const current = replacement ? host.beginMapConnection()! : previous;
  host.setRelayNetworkState(current, { phase: 'connected', protocol: 'resume' });
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action: {
    requestId: 1, runtimeSessionId, gameSessionId, connectionGeneration: previous,
    controlGeneration: 0, taskIntentGeneration: 1, type: 'Attack', targetGid: 7,
  } }] });
  expect(native).not.toHaveBeenCalled();
});

test('a fresh character login clears the previous connection failure once synced', async () => {
  const { host, worker } = await readyHost();
  host.beginGameSession(77, 'prontera.gat');
  host.beginMapConnection();
  host.degradeConnection('map-socket-closed');
  host.beginGameSession(77, 'payon.gat');
  host.beginMapConnection();
  worker.reply({ runtimeSessionId: worker.messages[0]!.runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'status', worldReady: true, streamStatus: 'world-ready' },
  ] });
  expect(host.state.worldReady).toBe(true);
  expect(formatKoreSections(host.state).headline).not.toContain('DEGRADED');
});

test('resident backpressure does not advance received bytes for a rejected chunk', async () => {
  const { host, worker } = await readyHost();
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  for (let index = 0; index < 512; index += 1) expect(host.mirrorMapData(generation!, new Uint8Array([index & 0xff]))).toBe(true);
  expect(host.mirrorMapData(generation!, new Uint8Array([0xaa]))).toBe(false);
  expect(host.state.receivedBytes).toBe(512);
  const firstGame = worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'gameData');
  expect(bridgeRecord(firstGame!)).toMatchObject({ sequence: 0, byteOffset: 0 });
});

test('resumable map mirror stops when replay exceeds the KE queue', async () => {
  const { host } = await readyHost({ networkStateVersion: 1 });
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection()!;
  host.setRelayNetworkState(generation, { phase: 'recovering', protocol: 'resume' });
  for (let index = 0; index < 512; index++) expect(host.mirrorMapData(generation, Uint8Array.of(index))).toBe(true);
  expect(host.mirrorMapData(generation, Uint8Array.of(1))).toBe(false);
  expect(host.state).toMatchObject({ streamStatus: 'degraded', degradedReason: 'relay-game-queue-full', receivedBytes: 512 });
  expect(host.setRelayNetworkState(generation, { phase: 'connected', protocol: 'resume' })).toBe(false);
});

test('batch-capable relay mirror retains the byte budget and reports actual loss', async () => {
  const { host } = await readyHost({ networkStateVersion: 1, gameDataBatchVersion: 1 });
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection()!;
  host.setRelayNetworkState(generation, { phase: 'recovering', protocol: 'resume' });
  expect(host.mirrorMapData(generation, new Uint8Array(2 * 1024 * 1024))).toBe(true);
  expect(host.mirrorMapData(generation, Uint8Array.of(1))).toBe(false);
  expect(host.state).toMatchObject({ streamStatus: 'degraded', degradedReason: 'relay-game-queue-full', receivedBytes: 2 * 1024 * 1024 });
});

test('resident connection degradation survives a full ingress buffer', async () => {
  const { host, worker } = await readyHost();
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  for (let index = 0; index < 512; index += 1) expect(host.mirrorMapData(generation!, new Uint8Array([index & 0xff]))).toBe(true);
  for (let index = 0; index < 1024; index += 1) host.debugCommand('ai auto');
  expect(host.degradeConnection('map-socket-closed')).toBe(true);

  const acknowledged = new Set<number>();
  for (let index = 0; index < worker.messages.length; index += 1) {
    const message = worker.messages[index]!;
    if (message.type !== 'queue' || acknowledged.has(message.requestId!)) continue;
    acknowledged.add(message.requestId!);
    worker.reply({ runtimeSessionId: message.runtimeSessionId, type: 'eventAccepted', requestId: message.requestId!, result: { kind: 'accepted' } });
  }
  expect(worker.messages.some(message => message.type === 'queue' && bridgeRecord(message).kind === 'connectionDegraded'
    && bridgeRecord(message).reason === 'map-socket-closed')).toBe(true);
});

test('resident action evidence survives a control-only full ingress buffer', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => false);
  Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  for (let index = 0; index < 1024; index += 1) host.debugCommand('ai auto');
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action: {
    requestId: 9001, runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation,
    controlGeneration: 0, taskIntentGeneration: 1, type: 'Attack', targetGid: 7,
  } }] });
  expect(native).toHaveBeenCalledTimes(1);

  const acknowledged = new Set<number>();
  for (let index = 0; index < worker.messages.length; index += 1) {
    const message = worker.messages[index]!;
    if (message.type !== 'queue' || acknowledged.has(message.requestId!)) continue;
    acknowledged.add(message.requestId!);
    worker.reply({ runtimeSessionId: message.runtimeSessionId, type: 'eventAccepted', requestId: message.requestId!, result: { kind: 'accepted' } });
  }
  expect(worker.messages.some(message => message.type === 'queue' && bridgeRecord(message).kind === 'actionResult'
    && bridgeRecord(message).requestId === 9001 && bridgeRecord(message).accepted === false)).toBe(true);
});

test('raw command text and Rust action context cross the bridge unchanged', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  expect(host.debugCommand('ai auto')).toBe(true);
  const command = worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'command');
  expect(bridgeRecord(command!).command).toBe('ai auto');
  expect(bridgeRecord(command!).hostNetworkSnapshot).toMatchObject({ gameSessionId: gameId, bytesSent: 0 });
  const action = { requestId: 44, runtimeSessionId: worker.messages[0]!.runtimeSessionId, gameSessionId: gameId,
    connectionGeneration: generation, controlGeneration: 7, type: 'UseItem', inventoryIndex: 9, targetGid: 7, taskIntentGeneration: 12 };
  worker.reply({ runtimeSessionId: worker.messages[0]!.runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action, taskIntentGeneration: 12 }] });
  expect(native).toHaveBeenCalledWith(expect.objectContaining({ requestId: 44, type: 'UseItem', taskIntentGeneration: 12 }));
  const result = worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'actionResult');
  expect(bridgeRecord(result!)).toMatchObject({ requestId: 44, accepted: true, context: { gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 7 } });
});

test('malformed action variants and unsupported capabilities are rejected before native send', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true); Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat'); const generation = host.beginMapConnection();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  for (const action of [
    { requestId: 1, runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 0, taskIntentGeneration: 1, type: 'Attack' },
    { requestId: 2, runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 0, taskIntentGeneration: 1, type: 'UnknownAction' },
  ]) worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action }] });
  expect(native).not.toHaveBeenCalled();
  expect(worker.messages.filter(message => message.type === 'queue' && bridgeRecord(message).kind === 'actionResult').map(message => bridgeRecord(message).reason))
    .toEqual(['malformed-action', 'unsupported-action']);
});

test('SelectWarpPoint actions are validated at the native transport boundary', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const action = (requestId: number, extra: object) => ({ requestId, runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 0, taskIntentGeneration: 1, type: 'SelectWarpPoint', ...extra });
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'action', action: action(1, { skillId: 26, mapName: 'prontera.gat' }) },
    { kind: 'action', action: action(2, { skillId: 0, mapName: 'prontera.gat' }) },
    { kind: 'action', action: action(3, { skillId: 26, mapName: '' }) },
    { kind: 'action', action: action(4, { skillId: 26, mapName: 'a_map_name_that_is_far_too_long.gat' }) },
    { kind: 'action', action: action(5, { skillId: 26 }) },
  ] });
  expect(native).toHaveBeenCalledTimes(1);
  expect(host.state.actions.map(entry => [entry.requestId, entry.accepted, entry.reason])).toEqual([
    [1, true, null],
    [2, false, 'malformed-action'],
    [3, false, 'malformed-action'],
    [4, false, 'malformed-action'],
    [5, false, 'malformed-action'],
  ]);
});

test('SelectPoison reaches the native sender with both connection-local sequences', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const gameSessionId = host.beginGameSession(77, 'prontera.gat');
  const connectionGeneration = host.beginMapConnection({ clientPacketObservation: true });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const action = { type: 'SelectPoison', requestId: 1, runtimeSessionId, gameSessionId, connectionGeneration,
    controlGeneration: 0, taskIntentGeneration: 1, itemId: 12721, menuSequence: 2, clientPacketSequence: 4 };
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'action', action },
    { kind: 'action', action: { ...action, requestId: 2, itemId: 0x1_0000_0000 } },
    { kind: 'action', action: { ...action, requestId: 3, menuSequence: 0 } },
    { kind: 'action', action: { ...action, requestId: 4, clientPacketSequence: null } },
  ] });
  expect(native).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(action));
  const results = worker.messages.filter(message => message.type === 'queue' && bridgeRecord(message).kind === 'actionResult');
  expect(results.map(message => bridgeRecord(message))).toMatchObject([
    { requestId: 1, accepted: true },
    { requestId: 2, accepted: false, reason: 'malformed-action' },
    { requestId: 3, accepted: false, reason: 'malformed-action' },
    { requestId: 4, accepted: false, reason: 'malformed-action' },
  ]);
});

test('native refusal is returned to Rust and Host exposes no route or recovery controller', async () => {
  const { host, worker, page } = await readyHost();
  Object.assign(page, { KoreEngineNativeAction: () => false });
  const gameId = host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  const action = { requestId: 45, runtimeSessionId: worker.messages[0]!.runtimeSessionId, gameSessionId: gameId,
    connectionGeneration: generation, controlGeneration: 1, taskIntentGeneration: 1, type: 'MoveTo', x: 3, y: 4 };
  worker.reply({ runtimeSessionId: worker.messages[0]!.runtimeSessionId, type: 'outputs', outputs: [{ kind: 'action', action }] });
  const result = worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'actionResult');
  expect(bridgeRecord(result!)).toMatchObject({ requestId: 45, accepted: false, reason: 'native-action-rejected' });
  expect('debugRouteGo' in host).toBe(false);
  expect('debugRoutePreview' in host).toBe(false);
  expect('recoveryMirror' in host).toBe(false);
});

test('Rust route actions use the action transport and preserve route result correlation', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true); Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat'); const generation = host.beginMapConnection();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'routeAction', routeId: 9, action: {
    runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 0, requestId: 55,
    expectedMap: 'prontera', waitForMap: null, action: { type: 'MoveTo', x: 3, y: 4 },
  } }] });
  expect(native).toHaveBeenCalledWith(expect.objectContaining({ type: 'MoveTo', x: 3, y: 4, routeId: 9 }));
  const result = worker.messages.find(message => message.type === 'queue' && bridgeRecord(message).kind === 'actionResult');
  expect(bridgeRecord(result!)).toMatchObject({ requestId: 55, routeId: 9, accepted: true });
});

test('map connection degradation crosses the bridge and blocks further raw ingress', async () => {
  const { host, worker } = await readyHost();
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  expect(host.degradeConnection('map-socket-closed')).toBe(true);
  expect(host.state.streamStatus).toBe('degraded');
  expect(host.mirrorMapData(generation!, new Uint8Array([1]))).toBe(false);
  expect(worker.messages.some(message => message.type === 'queue' && bridgeRecord(message).kind === 'connectionDegraded'
    && bridgeRecord(message).reason === 'map-socket-closed')).toBe(true);
});

test('resident action queue fallback wraps bare actions for the native adapter', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn(() => true); Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat'); const generation = host.beginMapConnection();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'outputs', actions: [{ requestId: 21, runtimeSessionId, gameSessionId: gameId,
    connectionGeneration: generation, controlGeneration: 0, taskIntentGeneration: 1, type: 'Attack', targetGid: 7 }], status: [] });
  expect(native).toHaveBeenCalledWith(expect.objectContaining({ requestId: 21, type: 'Attack', targetGid: 7 }));
});

test('Rust status output updates the host stream status without retaining world state', async () => {
  const { host, worker } = await readyHost();
  worker.reply({ runtimeSessionId: worker.messages[0]!.runtimeSessionId, type: 'outputs', outputs: [{ kind: 'status',
    runtimeState: 'ready', revision: 5, worldReady: true, streamStatus: 'world-ready', nextDeadlineMs: null, aiMode: 'auto', aiModeSynced: true }] });
  expect(host.state.streamStatus).toBe('world-ready');
  expect(host.state.worldReady).toBe(true);
  expect('selfActor' in host.state).toBe(false);
});

test('new map connections restart raw stream sequence and byte offset', async () => {
  const { host, worker } = await readyHost();
  host.beginGameSession(77, 'prontera.gat');
  const first = host.beginMapConnection();
  expect(host.mirrorMapData(first!, new Uint8Array([1, 2]))).toBe(true);
  const second = host.beginMapConnection();
  expect(host.mirrorMapData(second!, new Uint8Array([3]))).toBe(true);
  const gameRecords = worker.messages.filter(message => message.type === 'queue' && bridgeRecord(message).kind === 'gameData');
  expect(bridgeRecord(gameRecords.at(-1)!)).toMatchObject({ sequence: 0, byteOffset: 0 });
});

test('panel only renders Rust diagnostics and raw command controls', () => {
  class FakeElement extends EventTarget {
    style: Record<string, string> = {}; children: FakeElement[] = []; textContent = ''; value = ''; readOnly = false; rows = 0; type = '';
    constructor(public tagName: string) { super(); this.tagName = tagName.toUpperCase(); }
    append(...nodes: FakeElement[]) { this.children.push(...nodes); }
    setAttribute() {}
  }
  const document = { createElement: (tag: string) => new FakeElement(tag) } as unknown as Document;
  const cleared: string[] = [];
  const view = createKorePanel({ page: { document }, host: { clearConsole: () => cleared.push('cleared'), debugCommand: () => false } });
  expect(view.panel.style.position).toBe('fixed');
  expect(Number(view.panel.style.zIndex)).toBeGreaterThan(1000);
  expect(view.panel.style.maxWidth).toBe('calc(100vw - 24px)');
  expect(view.infoNode.readOnly).toBe(true);
  expect(view.consoleNode.readOnly).toBe(true);
  view.update({ status: 'runtime-ready', packageId: null, mode: null, runtimeGeneration: 1, profile: 'lastro-20211103', gameSessionId: null, disconnect: null,
    connectionGeneration: null, streamStatus: 'awaiting-sync', worldReady: false, mapResourceState: 'idle', receivedBytes: 0, sentBytes: 0,
    degradedReason: null, logs: [{ level: 'info', text: 'ready', timestamp: 0 }], runtimeStatus: null, lastDiagnostic: null, lastCommandResult: null, configIdentity: null,
    lastWorldState: null, lastWorldStateAt: null, heartbeat: null, actions: [], diagnosticLog: [] });
  expect(view.consoleNode.value).toContain('[info] ready');
  view.clearButton.dispatchEvent(new Event('click'));
  expect(cleared).toEqual(['cleared']);
});

const baseState = {
  disconnect: null,
  status: 'runtime-ready', packageId: null, mode: null, runtimeGeneration: 1, profile: 'lastro-20211103', gameSessionId: null,
  connectionGeneration: null, streamStatus: 'world-ready', worldReady: true, mapResourceState: 'ready', receivedBytes: 0, sentBytes: 0,
  degradedReason: null, logs: [], runtimeStatus: null, lastDiagnostic: null, lastCommandResult: null, configIdentity: null,
  lastWorldState: null, lastWorldStateAt: null, heartbeat: null, actions: [], diagnosticLog: [],
} as const;

test('host records native action outcomes and rejected commands for the debug panel', async () => {
  const { host, worker, page } = await readyHost();
  const native = vi.fn((action: { requestId: number }) => action.requestId === 1);
  Object.assign(page, { KoreEngineNativeAction: native });
  const gameId = host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const action = (requestId: number, extra: object) => ({ requestId, runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 0, taskIntentGeneration: 1, ...extra });
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'action', action: action(1, { type: 'MoveTo', x: 150, y: 180 }) },
    { kind: 'action', action: action(2, { type: 'Attack', targetGid: 9 }) },
    { kind: 'action', action: action(3, { type: 'MoveTo', x: 5000, y: 1 }) },
  ] });
  expect(host.state.actions.map(entry => [entry.requestId, entry.type, entry.detail, entry.accepted, entry.reason])).toEqual([
    [1, 'MoveTo', 'x=150 y=180', true, null],
    [2, 'Attack', 'targetGid=9', false, 'native-action-rejected'],
    [3, 'MoveTo', 'x=5000 y=1', false, 'malformed-action'],
  ]);
  const text = formatKoreSections(host.state).actions;
  expect(text).toContain('#1 MoveTo x=150 y=180 -> ACCEPTED');
  expect(text).toContain('#2 Attack targetGid=9 -> REJECTED(native-action-rejected)');
  expect(host.state.logs.some(entry => entry.level === 'warn' && entry.text.includes('action rejected: Attack #2'))).toBe(true);
  expect(host.debugCommand('   ')).toBe(false);
  expect(host.state.logs.at(-1)).toMatchObject({ level: 'warn', text: 'command not sent: empty-command' });
});

test('host reports commands that cannot be sent and echoes accepted ones with their result', async () => {
  const fixture = packageFixture('lastro-20211103', {}, 2);
  const cold = createKoreIntegration({ page: pageFor(fixture), manifest: fixture.executable, createWorker: () => new FakeWorker() });
  expect(cold.debugCommand('ai auto')).toBe(false);
  expect(cold.state.logs.at(-1)).toMatchObject({ level: 'warn', text: 'command not sent: runtime-not-ready' });

  const { host, worker } = await readyHost();
  expect(host.reloadConfig('all')).toBe(false);
  expect(host.state.logs.at(-1)!.text).toContain('reload not sent');
  host.beginGameSession(77, 'prontera.gat');
  expect(host.debugCommand('ai auto')).toBe(true);
  expect(host.state.logs.at(-1)).toMatchObject({ level: 'info', text: '> ai auto' });
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{ kind: 'commandResult', result: { kind: 'error', code: 'ai-world-not-ready', message: 'World is not ready' } }] });
  expect(host.state.lastCommandResult).toMatchObject({ kind: 'error' });
  expect(host.state.logs.at(-1)).toMatchObject({ level: 'warn', text: '< ERROR ai-world-not-ready: World is not ready' });
  expect(formatKoreSections(host.state).command).toBe('ERROR ai-world-not-ready: World is not ready');
});

test('host leaves reload summaries to the Rust config logs', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  host.beginGameSession(77, 'prontera.gat');
  expect(host.debugCommand('reload all')).toBe(true);
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'log', level: 'warning', domain: 'config', text: '您的配置行 config.txt 第 2 行 `a -1` 无效，该配置将使用默认值代替，请检查您的配置文件。', timestamp: 5 },
    { kind: 'commandResult', result: { kind: 'reload', accepted: true, target: 'all', effectiveRevision: 1, diagnostics: [{ severity: 'warning', fileName: 'config.txt', line: 2, key: 'a', code: 'config-value-invalid', message: 'x' }] } },
  ] });
  expect(host.state.lastCommandResult).toMatchObject({ kind: 'reload', accepted: true });
  expect(host.state.logs.some(entry => entry.domain === 'config' && entry.level === 'warning' && entry.text.includes('无效'))).toBe(true);
  expect(host.state.logs.some(entry => entry.text.includes('ACCEPTED') || entry.text.includes('REJECTED'))).toBe(false);
});

test('error and protocol logs are also kept in errorLog, which the console cap and clear do not touch', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  host.beginGameSession(77, 'prontera.gat');
  const dropped = '封包：unknown-packet-length:0xfffe，同一数据块里后面的 46 字节封包被丢弃。前后字节：01 02 | fe ff fd ff';
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'log', level: 'message', domain: 'protocol', text: '封包：未登记的 opcode 0x0c0a 已当作 marker', timestamp: 1 },
    { kind: 'log', level: 'error', domain: 'protocol', text: dropped, timestamp: 2 },
    { kind: 'log', level: 'error', domain: 'protocol', text: dropped, timestamp: 3 },
    { kind: 'log', level: 'message', domain: 'attackMon', text: '攻击目标 1002', timestamp: 4 },
    { kind: 'error', code: 'route-plan-failed', message: 'Runtime failed' },
  ] });
  // 只留 error 与 protocol；连续相同的同一条不重复记。
  expect(host.state.errorLog!.map(entry => entry.text)).toEqual([
    '封包：未登记的 opcode 0x0c0a 已当作 marker', dropped, 'Runtime failed',
  ]);
  expect(host.state.errorLog![1]).toMatchObject({ level: 'error', domain: 'protocol' });

  host.clearConsole();
  expect(host.state.logs).toHaveLength(0);
  expect(host.state.errorLog).toHaveLength(3);
});

test('errorLog keeps the newest 200 severe entries while the console keeps 1000', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  host.beginGameSession(77, 'prontera.gat');
  const outputs = Array.from({ length: 1100 }, (_, index) => ({
    kind: 'log', level: index % 2 === 0 ? 'message' : 'error', domain: index % 2 === 0 ? 'attackMon' : 'protocol', text: `entry ${index}`, timestamp: index,
  }));
  worker.reply({ runtimeSessionId, type: 'outputs', outputs });
  expect(host.state.logs).toHaveLength(1000);
  expect(host.state.errorLog).toHaveLength(200);
  expect(host.state.errorLog!.at(-1)!.text).toBe('entry 1099');
  expect(host.state.errorLog![0]!.text).toBe('entry 701');
});

test('sendCommandText correlates silent outputs without writing the console', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  host.beginGameSession(77, 'prontera.gat');
  const outputs: Array<{ command: string; result: unknown; silent: boolean }> = [];
  const unsubscribe = host.onCommandOutput(output => outputs.push(output));
  expect(host.sendCommandText('s', { silent: true })).toBe(true);
  const record = bridgeRecord(worker.messages.filter(message => message.type === 'queue').at(-1)!);
  expect(record.kind).toBe('command');
  expect(record.command).toBe('s');
  expect(typeof record.bridgeSequence).toBe('number');
  expect(host.state.logs.some(entry => entry.text === '> s')).toBe(false);

  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [{
    kind: 'commandResult', bridgeSequence: record.bridgeSequence,
    result: { kind: 'output', command: 's', ok: true, blocks: [{ type: 'text', domain: 'info', level: 'message', text: 'ok' }] },
  }] });
  expect(outputs).toHaveLength(1);
  expect(outputs[0]).toMatchObject({ command: 's', silent: true });
  expect(host.state.logs.some(entry => entry.text.includes('< '))).toBe(false);
  expect(host.state.lastCommandResult).toBeNull();
  unsubscribe();
});

test('host forwards Rust domain logs from both output and legacy log events', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'log', level: 'message', domain: 'attackMon', text: '攻击目标 1002', timestamp: 5 },
  ] });
  expect(host.state.logs.at(-1)).toMatchObject({ level: 'message', domain: 'attackMon', text: '攻击目标 1002' });

  worker.reply({ runtimeSessionId, type: 'log', level: 'warning', domain: 'route', text: '路线 1 failed' });
  expect(host.state.logs.at(-1)).toMatchObject({ level: 'warning', domain: 'route', text: '路线 1 failed' });
});

test('host drains Worker outputs that stay queued across two heartbeats, but not ones it is already collecting', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const drains = () => worker.messages.filter(message => message.type === 'drainOutputs').length;
  const queued = { actions: 2, status: 1 };

  worker.reply({ runtimeSessionId, type: 'heartbeat', nextDeadlineMs: 1, queueDepth: queued });
  expect(drains()).toBe(0);
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [] });
  worker.reply({ runtimeSessionId, type: 'heartbeat', nextDeadlineMs: 1, queueDepth: queued });
  expect(drains()).toBe(0);

  worker.reply({ runtimeSessionId, type: 'heartbeat', nextDeadlineMs: 1, queueDepth: queued });
  expect(drains()).toBe(1);
  expect(host.state.logs.some(log => log.level === 'warn' && log.text.includes('Worker 输出队列滞留'))).toBe(true);
});

test('a busy Worker is reported as busy instead of as a lost output notice', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const drains = () => worker.messages.filter(message => message.type === 'drainOutputs').length;
  const beat = { type: 'heartbeat', nextDeadlineMs: 1, queueDepth: { actions: 1, status: 0 }, queueWaitMs: 1800, slowTask: { label: 'queue', ms: 1700 } };

  worker.reply({ runtimeSessionId, ...beat });
  worker.reply({ runtimeSessionId, ...beat });
  worker.reply({ runtimeSessionId, ...beat });
  expect(drains()).toBe(0);
  expect(host.state.logs.some(log => log.text.includes('输出队列滞留'))).toBe(false);
  const busyLogs = host.state.logs.filter(log => log.text.includes('Worker 处理被占住'));
  expect(busyLogs).toHaveLength(1);
  expect(busyLogs[0]!.text).toContain('queue 1700ms');
});

test('host keeps Rust status and decision history apart from the heartbeat', async () => {
  const { host, worker } = await readyHost();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  const diagnostic = (extra: object) => ({ kind: 'diagnostic', code: 'ai-state', message: 'ready', task: 'combat', nextAction: null, reason: null,
    targetGid: null, targetX: null, targetY: null, visibleMonsters: 0, eligibleMonsters: 0, decisionAction: null, decisionTrace: null, taskIntentGeneration: 1, ...extra });
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'status', runtimeState: 'ready', revision: 3, worldReady: true, streamStatus: 'world-ready', nextDeadlineMs: 5, aiMode: 'auto', aiModeSynced: true },
    diagnostic({}), diagnostic({ visibleMonsters: 3 }), diagnostic({ reason: 'no-target', nextAction: 'MoveTo' }),
  ] });
  worker.reply({ runtimeSessionId, type: 'heartbeat', nextDeadlineMs: 9, queueDepth: { ingress: 0 } });
  expect(host.state.runtimeStatus).toMatchObject({ aiMode: 'auto', revision: 3 });
  expect(host.state.heartbeat).toMatchObject({ nextDeadlineMs: 9 });
  expect(host.state.diagnosticLog).toHaveLength(2);
  const sections = formatKoreSections(host.state);
  expect(sections.headline).toBe('[runtime-ready] stream=world-ready worldReady=true ai=auto');
  expect(sections.world).toContain('Rust retains WorldState');
  expect(sections.host).toContain('mode=auto synced');
  expect(sections.decision).toContain('ai-state task=combat next=MoveTo decided=- target=- why=no-target');
});

class PanelElement extends EventTarget {
  style: Record<string, string> = {}; children: PanelElement[] = []; textContent = ''; value = ''; readOnly = false; rows = 0; type = '';
  constructor(public tagName: string) { super(); this.tagName = tagName.toUpperCase(); }
  append(...nodes: PanelElement[]) { this.children.push(...nodes); }
  setAttribute() {}
}
const panelDocument = { createElement: (tag: string) => new PanelElement(tag) } as unknown as Document;
function descendants(root: PanelElement): PanelElement[] { return root.children.flatMap(child => [child, ...descendants(child)]); }
function buttonLabelled(view: { panel: HTMLElement }, label: string) {
  const found = descendants(view.panel as unknown as PanelElement).find(node => node.tagName === 'BUTTON' && node.textContent === label);
  if (!found) throw new Error(`no button ${label}`);
  return found;
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test('panel quick commands go through the host and report unsent commands', () => {
  const debugCommand = vi.fn((command: string) => command !== 'ai off');
  const reloadConfig = vi.fn(() => true);
  const view = createKorePanel({ page: { document: panelDocument }, host: { clearConsole() {}, debugCommand, reloadConfig, debugMapRetry: () => false } });
  const click = (label: string) => buttonLabelled(view, label).dispatchEvent(new Event('click'));
  const note = () => (view.panel as unknown as PanelElement).children[2]!.textContent;
  click('ai auto');
  expect(debugCommand).toHaveBeenCalledWith('ai auto'); expect(note()).toBe('sent: ai auto');
  click('ai off');
  expect(note()).toBe('NOT sent: ai off - see console');
  click('reload all');
  expect(reloadConfig).toHaveBeenCalledWith('all');
  click('reload config');
  expect(reloadConfig).toHaveBeenLastCalledWith('config');
  view.commandInput.value = 'reload mon_control.txt';
  view.commandInput.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
  expect(reloadConfig).toHaveBeenLastCalledWith('mon_control.txt');
  click('map retry');
  expect(note()).toContain('map retry NOT sent');
  view.update({ ...baseState, logs: [], actions: [], diagnosticLog: [] });
  expect(view.infoNode.value).toContain('worldReady=true');
});

test('reload buttons live in the Editor tab, not the Status tab', () => {
  const view = createKorePanel({ page: { document: panelDocument }, host: { clearConsole() {}, debugCommand: () => true } });
  const [, , , , statusPane, editorPane] = (view.panel as unknown as PanelElement).children as PanelElement[];
  const labels = (pane: PanelElement) => descendants(pane).filter(node => node.tagName === 'BUTTON').map(node => node.textContent);
  expect(labels(statusPane!)).not.toEqual(expect.arrayContaining(['reload all']));
  expect(labels(editorPane!)).toEqual(expect.arrayContaining(['reload all', 'reload config', 'reload this file', 'Load', 'Save', 'Reset to default']));
  expect([statusPane!.style.display, editorPane!.style.display]).toEqual(['block', 'none']);
  view.editorTab.dispatchEvent(new Event('click'));
  expect([statusPane!.style.display, editorPane!.style.display]).toEqual(['none', 'block']);
});

test('control file editor loads, guards unsaved edits, saves, resets and reloads through the host', async () => {
  const owner = { profile: 'lastro-20211103', aid: 1, cid: 2, nid: 3 };
  const documents = [{ ...owner, fileName: 'config.txt', rawText: 'attackAuto 1\n', revision: 1 }, { ...owner, fileName: 'mon_control.txt', rawText: 'all 0 0 0\n', revision: 1 }];
  const debugCommand = vi.fn(() => true);
  const reloadConfig = vi.fn(() => true);
  const getConfigDocuments = vi.fn(async () => documents);
  const saveConfigDocument = vi.fn(async (document: typeof documents[number]) => ({ ...document, revision: 2 }));
  const view = createKorePanel({ page: { document: panelDocument }, host: { clearConsole() {}, debugCommand, reloadConfig, getConfigDocuments,
    saveConfigDocument, getConfigDefault: (fileName: string) => fileName === 'config.txt' ? 'default text\n' : null } });
  const editorNote = () => view.editorNote.textContent;

  view.editorTab.dispatchEvent(new Event('click'));
  await flush();
  expect(editorNote()).toContain('No verified aid/cid');
  expect(getConfigDocuments).not.toHaveBeenCalled();

  view.update({ ...baseState, configIdentity: { aid: 1, cid: 2, nid: 3 }, logs: [], actions: [], diagnosticLog: [] });
  buttonLabelled(view, 'Load').dispatchEvent(new Event('click'));
  await flush();
  expect(getConfigDocuments).toHaveBeenCalledWith(owner);
  expect(view.editor.value).toBe('attackAuto 1\n');
  expect(editorNote()).toBe('Loaded config.txt revision=1 lines=2');

  view.editor.value = 'attackAuto 0\n';
  view.fileSelect.value = 'mon_control.txt';
  view.fileSelect.dispatchEvent(new Event('change'));
  await flush();
  expect(view.fileSelect.value).toBe('config.txt');
  expect(view.editor.value).toBe('attackAuto 0\n');
  expect(editorNote()).toContain('unsaved changes');

  buttonLabelled(view, 'Save').dispatchEvent(new Event('click'));
  await flush();
  expect(saveConfigDocument).toHaveBeenCalledWith({ ...owner, fileName: 'config.txt', rawText: 'attackAuto 0\n' });
  expect(editorNote()).toContain('Saved config.txt revision=2');

  view.fileSelect.value = 'mon_control.txt';
  view.fileSelect.dispatchEvent(new Event('change'));
  await flush();
  expect(view.editor.value).toBe('all 0 0 0\n');

  buttonLabelled(view, 'Reset to default').dispatchEvent(new Event('click'));
  expect(editorNote()).toContain('No packaged default for mon_control.txt');
  view.fileSelect.value = 'config.txt';
  view.fileSelect.dispatchEvent(new Event('change'));
  await flush();
  buttonLabelled(view, 'Reset to default').dispatchEvent(new Event('click'));
  expect(view.editor.value).toBe('default text\n');

  buttonLabelled(view, 'Save + ai off + reload this file').dispatchEvent(new Event('click'));
  await flush();
  expect(debugCommand).toHaveBeenCalledWith('ai off');
  expect(reloadConfig).toHaveBeenCalledWith('config.txt');
  expect(saveConfigDocument).toHaveBeenLastCalledWith({ ...owner, fileName: 'config.txt', rawText: 'default text\n' });

  view.update({ ...baseState, lastCommandResult: { kind: 'error', code: 'reload-requires-ai-off', message: 'AI must be off' }, logs: [], actions: [], diagnosticLog: [] });
  expect(view.reloadResultNode.value).toBe('ERROR reload-requires-ai-off: AI must be off');
});

test('a browser Worker delivers each message to the host exactly once', async () => {
  // 浏览器的 Worker 会同时调用 addEventListener 监听器和 onmessage；Host 不能两处都注册。
  class BrowserLikeWorker extends FakeWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    override reply(message: unknown) {
      const event = new MessageEvent('message', { data: message });
      this.dispatchEvent(event);
      this.onmessage?.(event);
    }
  }
  const fixture = packageFixture('lastro-20211103', {}, 2);
  const worker = new BrowserLikeWorker();
  const page = pageFor(fixture);
  const native = vi.fn(() => true);
  Object.assign(page, { KoreEngineNativeAction: native });
  const host = createKoreIntegration({ page, manifest: fixture.executable, createWorker: () => worker });
  await host.start();
  const runtimeSessionId = worker.messages[0]!.runtimeSessionId;
  worker.reply({ runtimeSessionId, type: 'ready', packageId: fixture.manifest.packageId, worldReady: false, capabilities: { mapStream: true } });
  const gameId = host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  worker.reply({ runtimeSessionId, type: 'outputs', outputs: [
    { kind: 'commandResult', result: { kind: 'aiState', aiMode: 'auto', taskCount: 0 } },
    { kind: 'action', action: { requestId: 5, runtimeSessionId, gameSessionId: gameId, connectionGeneration: generation, controlGeneration: 0, taskIntentGeneration: 1, type: 'Attack', targetGid: 9 } },
  ] });
  expect(host.state.logs.filter(entry => entry.text.startsWith('< ai mode=auto'))).toHaveLength(1);
  expect(native).toHaveBeenCalledTimes(1);
  expect(host.state.actions).toHaveLength(1);
});

test('decision section shows the target class id and the name the monsters filter matches against', () => {
  const diagnostic = { kind: 'diagnostic', code: 'ai-state', message: 'ready', task: 'attack', nextAction: 'UseSkillOnTarget', reason: null,
    targetGid: 110031367, targetX: 31, targetY: 254, visibleMonsters: 2, eligibleMonsters: 2, decisionAction: 'UseSkill 20 lv3', decisionTrace: null,
    taskIntentGeneration: 1, targetClassId: 1242, targetName: '冰波利' };
  const sections = formatKoreSections({ ...baseState, lastDiagnostic: diagnostic, diagnosticLog: [], logs: [], actions: [] });
  expect(sections.decision).toContain('gid=110031367 at (31,254) class=1242 "冰波利"');
  expect(formatKoreDiagnosticLine(diagnostic)).toContain('target=110031367@(31,254) class=1242 "冰波利"');
  const unnamed = formatKoreSections({ ...baseState, lastDiagnostic: { ...diagnostic, targetClassId: 0, targetName: null }, diagnosticLog: [], logs: [], actions: [] });
  expect(unnamed.decision).toContain('class=0 (no name)');
});

test('disconnect keeps close code and the recent send rate for post-mortem', async () => {
  const { host } = await readyHost();
  host.beginGameSession(77, 'prontera.gat');
  const generation = host.beginMapConnection();
  expect(host.mirrorMapData(generation!, new Uint8Array([1, 2, 3, 4]))).toBe(true);
  for (let index = 0; index < 5; index += 1) expect(host.mirrorSentBytes(6, undefined, 0x0089)).toBe(true);
  expect(host.mirrorSentBytes(2, undefined, 0x007e)).toBe(true);
  expect(host.degradeConnection('map-socket-closed', { code: 1006, reason: 'gone', wasClean: false })).toBe(true);
  // 同一次断线的第二次无详情调用不能覆盖带 close 详情的那份。
  expect(host.degradeConnection('map-socket-closed')).toBe(true);
  const disconnect = host.state.disconnect!;
  expect(disconnect).toMatchObject({
    reason: 'map-socket-closed', closeCode: 1006, closeReason: 'gone', wasClean: false,
    sendsLast1s: 6, sendsLast10s: 6, sendsLast60s: 6, sentBytes: 32, receivedBytes: 4,
  });
  expect(disconnect.peakSendsPerSecond).toBe(6);
  expect(disconnect.topPacketsLast10s[0]).toEqual({ id: '0x0089', count: 5 });
  expect(disconnect.lastReceiveAgoMs).not.toBeNull();
  expect(host.state.logs.some(entry => entry.text.includes('连接断开') && entry.text.includes('code=1006'))).toBe(true);
  // 新连接开始后清掉上一次的断线记录。
  host.beginMapConnection();
  expect(host.state.disconnect).toBeNull();
});

const PLAIN_CAPABLE = ['fourQueues', 'oneShotDeadline', 'residentExecutor', 'plainQueues'];
afterEach(() => { vi.unstubAllGlobals(); });

async function queueModeHost(options: { queueMode?: 'auto' | 'shared' | 'plain'; capabilities?: string[]; withSab?: boolean }) {
  const fixture = packageFixture('lastro-20211103', {}, 2, 2, options.capabilities);
  const worker = new FakeWorker();
  const page = Object.assign(pageFor(fixture), options.withSab === false ? { crossOriginIsolated: false } : {});
  if (options.withSab === false) vi.stubGlobal('SharedArrayBuffer', undefined);
  const host = createKoreIntegration({ page, manifest: fixture.executable, createWorker: () => worker,
    ...(options.queueMode ? { queueMode: options.queueMode } : {}) });
  await host.start();
  return { fixture, worker, host };
}

test('queueMode is forwarded to the Worker in residentInit', async () => {
  const { worker } = await queueModeHost({ queueMode: 'plain', capabilities: PLAIN_CAPABLE });
  expect(worker.messages[0]).toMatchObject({ type: 'residentInit', queueMode: 'plain' });
});

test('queueMode defaults to auto', async () => {
  const { worker } = await queueModeHost({});
  expect(worker.messages[0]).toMatchObject({ type: 'residentInit', queueMode: 'auto' });
});

test('without SharedArrayBuffer a plainQueues package starts in auto mode', async () => {
  const { worker, host } = await queueModeHost({ queueMode: 'auto', capabilities: PLAIN_CAPABLE, withSab: false });
  expect(host.state.status).not.toBe('unavailable');
  expect(worker.messages[0]).toMatchObject({ type: 'residentInit', queueMode: 'auto' });
});

test('without SharedArrayBuffer an old package stays unavailable', async () => {
  const { worker, host } = await queueModeHost({ queueMode: 'auto', withSab: false });
  expect(host.state).toMatchObject({ status: 'unavailable', degradedReason: 'shared-array-buffer-unavailable' });
  expect(worker.messages).toHaveLength(0);
});

test('shared mode without SharedArrayBuffer is unavailable even for a plainQueues package', async () => {
  const { worker, host } = await queueModeHost({ queueMode: 'shared', capabilities: PLAIN_CAPABLE, withSab: false });
  expect(host.state).toMatchObject({ status: 'unavailable', degradedReason: 'shared-array-buffer-unavailable' });
  expect(worker.messages).toHaveLength(0);
});

test('plain mode on an old package is unsupported and never silently ignored', async () => {
  const { worker, host } = await queueModeHost({ queueMode: 'plain' });
  expect(host.state).toMatchObject({ status: 'unavailable', degradedReason: 'plain-queues-unsupported' });
  expect(worker.messages).toHaveLength(0);
});

test('state.queueMode follows the ready capabilities', async () => {
  const { fixture, worker, host } = await queueModeHost({ queueMode: 'plain', capabilities: PLAIN_CAPABLE });
  expect(host.state.queueMode).toBeNull();
  const init = worker.messages[0]!;
  worker.reply({ runtimeSessionId: init.runtimeSessionId, requestId: init.requestId, type: 'ready', packageId: fixture.manifest.packageId,
    worldReady: false, capabilities: { mapStream: true, queueMode: 'plain' } });
  expect(host.state.queueMode).toBe('plain');
});

test('a ready message from an older Worker without queueMode is treated as shared', async () => {
  const { fixture, worker, host } = await queueModeHost({});
  const init = worker.messages[0]!;
  worker.reply({ runtimeSessionId: init.runtimeSessionId, requestId: init.requestId, type: 'ready', packageId: fixture.manifest.packageId,
    worldReady: false, capabilities: { mapStream: true } });
  expect(host.state.queueMode).toBe('shared');
});

test('validateKoreManifest accepts the legacy and the plainQueues capability lists but nothing else', async () => {
  await expect(validateKoreManifest(packageFixture('lastro-20211103', {}, 2, 2).manifest)).resolves.toBeTruthy();
  await expect(validateKoreManifest(packageFixture('lastro-20211103', {}, 2, 2, PLAIN_CAPABLE).manifest)).resolves.toBeTruthy();
  await expect(validateKoreManifest(packageFixture('lastro-20211103', {}, 2, 2, ['plainQueues']).manifest)).rejects.toThrow('incompatible-package');
  await expect(validateKoreManifest(packageFixture('lastro-20211103', {}, 2, 2, [...PLAIN_CAPABLE, 'surprise']).manifest)).rejects.toThrow('incompatible-package');
});
