// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLoginPreferences, saveLoginPreferences } from '../src/runtime/login-preferences.mjs';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('login preferences', () => {
  it('defaults to auto relay and 2x without saved preferences', () => {
    expect(readLoginPreferences()).toEqual({ connectionMode: 'relay', serverProfileId: 'lastro-2x', relayProtocol: 'auto' });
  });
  it.each([
    ['relay', 'lastro-3x'], ['relay', 'lastro-2x'], ['direct', 'lastro-app'],
  ] as const)('restores %s and %s after saving', (connectionMode, serverProfileId) => {
    saveLoginPreferences({ connectionMode, serverProfileId });
    expect(readLoginPreferences()).toEqual({ connectionMode, serverProfileId, relayProtocol: 'auto' });
  });
  it('normalizes incompatible saved combinations', () => {
    saveLoginPreferences({ connectionMode: 'relay', serverProfileId: 'lastro-app' });
    expect(readLoginPreferences()).toEqual({ connectionMode: 'relay', serverProfileId: 'lastro-2x', relayProtocol: 'auto' });
    saveLoginPreferences({ connectionMode: 'direct', serverProfileId: 'lastro-3x' });
    expect(readLoginPreferences()).toEqual({ connectionMode: 'direct', serverProfileId: 'lastro-app', relayProtocol: 'auto' });
  });
  it('migrates older or unrecognized preferences without changing the saved server', () => {
    for (const relayProtocol of [undefined, 'unknown']) {
      localStorage.setItem('lastro-login-preferences', JSON.stringify({ connectionMode: 'relay', serverProfileId: 'lastro-3x', relayProtocol }));
      expect(readLoginPreferences()).toEqual({ connectionMode: 'relay', serverProfileId: 'lastro-3x', relayProtocol: 'auto' });
    }
  });
  it.each(['resume', 'legacy'] as const)('persists %s as a setting with no session data', relayProtocol => {
    const selection = { connectionMode: 'relay', serverProfileId: 'lastro-3x', relayProtocol } as const;
    saveLoginPreferences({ ...selection, ...{ token: 'discard-this-data' } });
    expect(readLoginPreferences()).toEqual(selection);
    expect(JSON.parse(localStorage.getItem('lastro-login-preferences')!)).toEqual(selection);
  });
  it('keeps login usable when preference storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readLoginPreferences()).toEqual({ connectionMode: 'relay', serverProfileId: 'lastro-2x', relayProtocol: 'auto' });
    expect(() => saveLoginPreferences({ connectionMode: 'relay', serverProfileId: 'lastro-3x' })).not.toThrow();
  });
});
