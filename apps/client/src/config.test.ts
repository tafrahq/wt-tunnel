import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { decodeConfig } from './config.ts';

const decode = (config: unknown) => decodeConfig(JSON.stringify(config), 'wt-tunnel.json');

const domain = 'dev.example.test';
const server = { host: 'wt-tunnel.example.test' };

describe('decoding the server block', () => {
  const apps = { app: { portEnv: 'APP_PORT' } };

  it.effect('accepts a host name or an IP address, with or without a port', () =>
    Effect.gen(function* decodeServers() {
      for (const candidate of [
        { host: 'wt-tunnel.example.test' },
        { host: '203.0.113.7' },
        { host: '2001:db8::7', port: 7001 },
      ]) {
        const config = yield* decode({ apps, domain, server: candidate });
        expect(config.server).toStrictEqual(candidate);
      }
    }),
  );

  it.effect('rejects a host that is neither, an out-of-range port, and a missing host', () =>
    Effect.gen(function* decodeBadServers() {
      for (const candidate of [{ host: 'not a host' }, { host: '203.0.113.4', port: 70_000 }, {}]) {
        const exit = yield* Effect.exit(decode({ apps, domain, server: candidate }));
        expect(exit).toMatchObject({ _tag: 'Failure' });
      }
    }),
  );

  it.effect('requires the server block', () =>
    Effect.gen(function* decodeWithoutServer() {
      const error = yield* Effect.flip(decode({ apps, domain }));
      expect(error.message).toContain('wt-tunnel.json is not a valid config');
      expect(error.message).toContain('server');
    }),
  );
});

describe('decoding wt-tunnel.json', () => {
  it.effect('decodes a minimal config as written', () =>
    Effect.gen(function* decodeMinimal() {
      const minimal = { apps: { app: { portEnv: 'APP_PORT' } }, domain, server };
      expect(yield* decode(minimal)).toStrictEqual(minimal);
    }),
  );

  it.effect('rejects app labels that are not DNS labels', () =>
    Effect.gen(function* decodeBadLabel() {
      const exit = yield* Effect.exit(
        decode({ apps: { My_App: { portEnv: 'APP_PORT' } }, domain, server }),
      );
      expect(exit).toMatchObject({ _tag: 'Failure' });
    }),
  );

  it.effect('rejects two apps sharing a port variable', () =>
    Effect.gen(function* decodeSharedEnv() {
      const error = yield* Effect.flip(
        decode({ apps: { api: { portEnv: 'PORT' }, app: { portEnv: 'PORT' } }, domain, server }),
      );
      expect(error.message).toContain('PORT twice');
    }),
  );
});

describe('decoding app options', () => {
  it.effect('accepts services without a route and pinned ports, but not the same pin twice', () =>
    Effect.gen(function* decodeOptions() {
      const config = yield* decode({
        apps: {
          api: { port: 8787, portEnv: 'API_PORT' },
          db: { portEnv: 'DB_PORT', route: false },
        },
        domain,
        server,
      });
      expect(config.apps).toStrictEqual({
        api: { port: 8787, portEnv: 'API_PORT' },
        db: { portEnv: 'DB_PORT', route: false },
      });
      const error = yield* Effect.flip(
        decode({
          apps: {
            first: { port: 8787, portEnv: 'A_PORT' },
            second: { port: 8787, portEnv: 'B_PORT' },
          },
          domain,
          server,
        }),
      );
      expect(error.message).toContain('pins port 8787 twice');
    }),
  );
});
