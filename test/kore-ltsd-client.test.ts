import { expect, test, vi } from 'vitest';
import { createKoreLtsdClient, openKoreLtsdPage } from '../src/kore/kore-ltsd-client.mjs';

test('native authorization opens its complete LTSD URL through Tauri', async () => {
  const url = 'https://ltsd.ro/ke/device?code=BCDF-GHJK';
  const invoke = vi.fn(async () => undefined);
  const open = vi.fn();
  const page = { LastRONativeBuild: true, __TAURI__: { core: { invoke } }, open };
  await expect(openKoreLtsdPage(page, url)).resolves.toBe(true);
  expect(invoke).toHaveBeenCalledWith('open_ke_ltsd_url', { url });
  expect(open).not.toHaveBeenCalled();
  invoke.mockRejectedValueOnce(new Error('no default browser'));
  await expect(openKoreLtsdPage(page, url)).resolves.toBe(false);
});

test('LTSD links in the browser keep opening a separate tab', () => {
  const url = 'https://ltsd.ro/ke';
  const open = vi.fn(() => ({}));
  expect(openKoreLtsdPage({ open }, url)).toBe(true);
  expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');
});

function createHarness(responses: Array<{ status: number; body?: unknown }>) {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const calls: Array<{ input: URL; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: URL, init: RequestInit) => {
    calls.push({ input, init });
    const next = responses.shift() ?? { status: 204 };
    return new Response(next.body == null ? null : JSON.stringify(next.body), { status: next.status });
  });
  let now = 1_800_000_000_000;
  const client = createKoreLtsdClient({
    page: { localStorage: storage, fetch: fetchImpl } as never,
    now: () => now,
  });
  return { client, calls, fetchImpl, storage, setNow: (value: number) => { now = value; } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('starts device authorization without exposing or logging the device code', async () => {
  const deviceCode = 'd'.repeat(43);
  const harness = createHarness([{ status: 200, body: {
    device_code: deviceCode,
    user_code: 'BCDF-GHJK',
    verification_uri: 'https://ltsd.ro/ke/device',
    verification_uri_complete: 'https://ltsd.ro/ke/device?code=BCDF-GHJK',
    expires_in: 600,
    interval: 5,
  } }]);

  const result = await harness.client.beginDeviceAuthorization();

  expect(result).toMatchObject({ userCode: 'BCDF-GHJK', expiresAt: 1_800_000_600_000, interval: 5 });
  expect(JSON.stringify(result)).not.toContain(deviceCode);
  expect(harness.calls[0]?.input.href).toBe('https://ltsd.ro/api/v1/ke/device/code');
  expect(harness.calls[0]?.init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
  expect(harness.calls[0]?.init.headers).toMatchObject({ 'content-type': 'application/json' });
  expect(harness.calls[0]?.init.body).toBe(JSON.stringify({ label: 'RoBrowser KoreEngine' }));
});

test('polls no sooner than five seconds and stores an approved token globally', async () => {
  const accessToken = `ke1_${'a'.repeat(43)}`;
  const harness = createHarness([
    { status: 200, body: { device_code: 'd'.repeat(43), user_code: 'BCDF-GHJK', verification_uri: 'https://ltsd.ro/ke/device', verification_uri_complete: 'https://ltsd.ro/ke/device?code=BCDF-GHJK', expires_in: 600, interval: 1 } },
    { status: 200, body: { status: 'pending', interval: 1 } },
    { status: 200, body: { status: 'approved', access_token: accessToken, token_type: 'Bearer', expires_at: 1_800_000_600_000 } },
  ]);
  await harness.client.beginDeviceAuthorization();
  harness.setNow(1_800_000_005_000);
  expect(await harness.client.pollDeviceAuthorization()).toMatchObject({ status: 'pending', interval: 5 });
  await expect(harness.client.pollDeviceAuthorization()).rejects.toThrow('device-poll-too-soon');
  harness.setNow(1_800_000_010_000);
  expect(await harness.client.pollDeviceAuthorization()).toEqual({ status: 'approved' });
  expect(harness.storage.getItem('kore-ltsd-token')).toContain(accessToken);
  expect(harness.calls[2]?.init.body).toBe(JSON.stringify({ device_code: 'd'.repeat(43) }));
});

test('a 401 clears the bearer token and never falls back inside the client', async () => {
  const harness = createHarness([{ status: 401, body: { error: { code: 'KE_AUTH_UNAUTHENTICATED' } } }]);
  harness.storage.setItem('kore-ltsd-token', JSON.stringify({ accessToken: `ke1_${'b'.repeat(43)}`, expiresAt: 1_900_000_000_000 }));

  const response = await harness.client.request('GET', '/api/v1/ke/me');

  expect(response).toMatchObject({ status: 401, ok: false, body: { error: { code: 'KE_AUTH_UNAUTHENTICATED' } } });
  expect(harness.storage.getItem('kore-ltsd-token')).toBeNull();
  expect(harness.calls[0]?.init.headers).toMatchObject({ authorization: `Bearer ke1_${'b'.repeat(43)}` });
  expect(harness.calls[0]?.init.credentials).toBe('omit');
});

test.each(['request rejected', 'revoke completed'] as const)('a replacement login survives after the old %s', async operation => {
  const harness = createHarness([]);
  const oldToken = `ke1_${'a'.repeat(43)}`;
  const newToken = `ke1_${'b'.repeat(43)}`;
  const response = deferred<Response>();
  const save = (accessToken: string) => harness.storage.setItem('kore-ltsd-token', JSON.stringify({ accessToken, expiresAt: 1_900_000_000_000 }));
  save(oldToken);
  harness.fetchImpl.mockReturnValueOnce(response.promise);

  const request = operation === 'request rejected'
    ? harness.client.request('POST', '/character-transfer-requests', { body: { aid: 11, cid: 22, nid: 33 } })
    : harness.client.revokeToken();
  save(newToken);
  const status = operation === 'request rejected' ? 401 : 204;
  response.resolve(new Response(status === 401 ? '{"error":{"code":"KE_AUTH_UNAUTHENTICATED"}}' : null, { status }));

  await expect(request).resolves.toMatchObject({ status });
  expect(harness.storage.getItem('kore-ltsd-token')).toBe(JSON.stringify({ accessToken: newToken, expiresAt: 1_900_000_000_000 }));
});

test('account verification ignores a reply for a replaced bearer token', async () => {
  const harness = createHarness([]);
  const save = (letter: string) => harness.storage.setItem('kore-ltsd-token', JSON.stringify({
    accessToken: `ke1_${letter.repeat(43)}`, expiresAt: 1_900_000_000_000,
  }));
  const response = deferred<Response>();
  save('a');
  harness.fetchImpl.mockReturnValueOnce(response.promise);
  const request = harness.client.getMe();
  save('b');
  response.resolve(new Response('{"user":{"id":"user-1","display_name":"Parker"}}', { status: 200 }));

  await expect(request).rejects.toThrow('ltsd-account-changed');
});

test('a transfer request rejects a token replaced after the account check', async () => {
  const harness = createHarness([{ status: 200, body: { user: { id: 'user-1', display_name: 'Parker' } } }]);
  const save = (letter: string) => harness.storage.setItem('kore-ltsd-token', JSON.stringify({
    accessToken: `ke1_${letter.repeat(43)}`, expiresAt: 1_900_000_000_000,
  }));
  save('a');
  await harness.client.getMe();
  expect(harness.client.hasCurrentAccount()).toBe(true);
  save('b');

  await expect(harness.client.request('POST', '/character-transfer-requests', {
    body: { aid: 11, cid: 22, nid: 33 }, requireCurrentAccount: true,
  })).rejects.toThrow('ltsd-account-changed');
  expect(harness.fetchImpl).toHaveBeenCalledOnce();
});

test('rejects verification links outside the LTSD device approval page', async () => {
  const harness = createHarness([{ status: 200, body: {
    device_code: 'd'.repeat(43), user_code: 'BCDF-GHJK',
    verification_uri: 'https://ltsd.ro/ke/device',
    verification_uri_complete: 'https://evil.example/approve?code=BCDF-GHJK',
    expires_in: 600, interval: 5,
  } }]);

  await expect(harness.client.beginDeviceAuthorization()).rejects.toThrow('device-verification-url-invalid');
  expect(harness.storage.getItem('kore-ltsd-pending-device')).toBeNull();
});


test('every LTSD request carries a timeout signal so a hung network cannot leave the panel waiting forever', async () => {
  const harness = createHarness([{ status: 200, body: { device_code: 'd'.repeat(43), user_code: 'BCDF-GHJK',
    verification_uri: 'https://ltsd.ro/ke/device', verification_uri_complete: 'https://ltsd.ro/ke/device?code=BCDF-GHJK',
    expires_in: 600, interval: 5 } }]);

  await harness.client.beginDeviceAuthorization();

  expect(harness.calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
});
