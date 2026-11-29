import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { emptyState, freshReservations, provisionContext, withNode } from '../test/fixtures.ts';
import { Port } from './domain.ts';
import { renderFrpcConfig, serverEndpoint } from './frpc-config.ts';
import { ports, routedApps } from './provision-ports.ts';
import { ensureAll } from './provision.ts';

const apps = {
  api: { port: 28_801, portEnv: 'API_PORT' },
  db: { port: 28_803, portEnv: 'DB_PORT', route: false },
  root: { port: 28_802, portEnv: 'WEB_PORT' },
};

const expected = [
  '# Written by wt-tunnel-client up.',
  'serverAddr = "wt-tunnel.example.test"',
  'serverPort = 7000',
  'user = "myproject.feat-x"',
  'loginFailExit = true',
  'auth.method = "token"',
  'auth.token = "{{ .Envs.WT_TUNNEL_SERVER_TOKEN }}"',
  'transport.tls.enable = true',
  'log.to = "console"',
  'log.disablePrintColor = true',
  '',
  '[[proxies]]',
  'name = "api"',
  'type = "http"',
  'localIP = "127.0.0.1"',
  'localPort = 28801',
  'customDomains = ["api.feat-x.dev.example.test"]',
  '',
  '[[proxies]]',
  'name = "root"',
  'type = "http"',
  'localIP = "127.0.0.1"',
  'localPort = 28802',
  'customDomains = ["feat-x.dev.example.test"]',
  '',
].join('\n');

describe('rendering frpc.toml', () => {
  it.effect(
    'proxies each routed app at <app>.<worktree>.<domain>, root at the bare worktree host',
    () =>
      Effect.gen(function* renderForThreeApps() {
        yield* freshReservations;
        const context = yield* provisionContext('feat-x', apps);
        const state = yield* ensureAll(context, emptyState(context), [ports]);
        const text = renderFrpcConfig(
          { host: 'wt-tunnel.example.test' },
          context.worktree,
          routedApps(context, state.ports),
        );

        expect(text).toBe(expected);
      }).pipe(withNode),
  );

  it.effect('uses the configured server port', () =>
    Effect.gen(function* renderWithPort() {
      const context = yield* provisionContext('feat-x', apps);
      const text = renderFrpcConfig(
        { host: 'wt-tunnel.example.test', port: Port.make(17_000) },
        context.worktree,
        [],
      );

      expect(text).toContain('serverAddr = "wt-tunnel.example.test"\nserverPort = 17000\n');
    }),
  );
});

describe('the server endpoint shown to the user', () => {
  it('brackets an IPv6 address and leaves IPv4 and host names alone', () => {
    expect(serverEndpoint({ host: '2001:db8::1' })).toBe('[2001:db8::1]:7000');
    expect(serverEndpoint({ host: '203.0.113.10', port: Port.make(7001) })).toBe(
      '203.0.113.10:7001',
    );
    expect(serverEndpoint({ host: 'wt-tunnel.example.test' })).toBe('wt-tunnel.example.test:7000');
  });
});
