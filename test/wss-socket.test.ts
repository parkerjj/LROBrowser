import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { RelayProtocol } from '../src/network/relay-resume-protocol.mjs';

function harness(mode = 'relay', serverId = 'lastro-2x', relayEndpoint?: string, relayProtocol?: RelayProtocol) {
  const source = readFileSync('generated/runtime/Online.js', 'utf8');
  const start = source.indexOf('function defaultSocketFactory(');
  const factory = source.slice(start, source.indexOf('/**', start));
  const direct = vi.fn(() => ({ direct: true }));
  const relay = vi.fn(() => ({ relay: true }));
  const context = vm.createContext({
    URL,
    Configs: { get: (key: string, fallback: unknown) => ({ connectionMode: mode, id: serverId, relayEndpoint, relayProtocol }[key] ?? fallback) },
    LastRODirectSocketFactory: direct,
    LastRORelaySocketFactory: relay,
  });
  vm.runInContext(factory, context);
  const create: (host: string, port: number) => unknown = vm.runInContext('defaultSocketFactory', context);
  return { create, direct, relay, context };
}

describe('Runtime socket factory routing', () => {
  it('routes to the installed platform relay with auto by default', () => {
    const { create, direct, relay } = harness();
    expect(create('port.lastro.cn', 26569)).toEqual({ relay: true });
    expect(relay).toHaveBeenCalledExactlyOnceWith('wss://port.lastro.cn/45.248.10.247:26569', 'auto');
    expect(direct).not.toHaveBeenCalled();
  });

  it.each(['resume', 'legacy'] as const)('passes the explicit %s setting for every new handoff socket', mode => {
    const { create, relay, direct } = harness('relay', 'lastro-3x', undefined, mode);
    create('port.lastro.cn', 28569);
    create('103.8.222.164', 28570);
    create('45.248.10.247', 28571);
    expect(relay.mock.calls).toEqual([
      ['wss://port.lastro.cn/45.248.10.247:28569', mode],
      ['wss://port.lastro.cn/103.8.222.164:28570', mode],
      ['wss://port.lastro.cn/45.248.10.247:28571', mode],
    ]);
    expect(direct).not.toHaveBeenCalled();
  });

  it('keeps App direct TCP independent of the relay preference', () => {
    const { create, direct, relay } = harness('direct', 'lastro-app', undefined, 'legacy');
    expect(create('port.lastro.cn', 27569)).toEqual({ direct: true });
    expect(direct).toHaveBeenCalledExactlyOnceWith('port.lastro.cn', 27569);
    expect(relay).not.toHaveBeenCalled();
  });

  it('keeps the existing official domain and server restrictions', () => {
    const approved = harness('relay', 'lastro-3x', 'wss://edge.lastro.cn/');
    approved.create('103.8.222.164', 28569);
    expect(approved.relay).toHaveBeenCalledExactlyOnceWith('wss://edge.lastro.cn/103.8.222.164:28569', 'auto');

    const rejected = harness('relay', 'lastro-3x', 'wss://attacker.invalid/');
    rejected.create('103.8.222.164', 28569);
    expect(rejected.relay).toHaveBeenCalledExactlyOnceWith('wss://port.lastro.cn/103.8.222.164:28569', 'auto');

    expect(() => harness('relay', 'lastro-app').create('port.lastro.cn', 27570)).toThrow(/App/);
    expect(() => harness('direct', 'lastro-2x').create('port.lastro.cn', 26569)).toThrow('直连暂时仅App服可用');
  });

  it('fails closed when the platform socket factory is unavailable', () => {
    const { create, context } = harness();
    context.LastRORelaySocketFactory = undefined;
    expect(() => create('port.lastro.cn', 26569)).toThrow('官方中转连接不可用');
  });
});
