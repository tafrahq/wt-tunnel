import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect, Redacted } from 'effect';

import { testConfig, testConfigJson, tmpDir, writeConfigDir } from '../test/fixtures.ts';
import { decodeServerConfig, isAllowed, loadServerConfig } from './config.ts';

/** A directory holding the fixture's ca.crt and ca.key, as a config's `ca` paths expect. */
const caDir = Effect.gen(function* withCa() {
  const dir = yield* tmpDir('wt-tunnel-server-config-');
  yield* Effect.promise(() => writeConfigDir(dir));
  return dir;
});

const decode = (config: unknown) =>
  caDir.pipe(
    Effect.flatMap((dir) => decodeServerConfig(JSON.stringify(config), 'config.json', dir)),
  );

describe('decoding the server config', () => {
  it.effect('keeps secrets redacted', () =>
    Effect.gen(function* decodeValid() {
      const config = yield* decode(testConfigJson);
      expect(config.domains).toStrictEqual(['dev.example.test', 'other.example.test']);
      expect(JSON.stringify(config)).not.toContain('test-auth-secret');
      expect(Redacted.value(config.tunnelToken)).toBe('tunnel-token-0123456789');
    }).pipe(Effect.scoped),
  );

  it.effect('rejects a short authSecret, no domains, a bad host and an empty allow list', () =>
    Effect.gen(function* decodeInvalid() {
      const invalid = [
        { ...testConfigJson, authSecret: 'short' },
        { ...testConfigJson, domains: [] },
        { ...testConfigJson, authHost: 'Not A Host' },
        { ...testConfigJson, ca: { cert: 'missing.crt', key: testConfigJson.ca.key } },
        { ...testConfigJson, allow: {} },
      ];
      for (const config of invalid) {
        const error = yield* Effect.flip(decode(config));
        expect(error.message).toContain('config.json');
      }
    }).pipe(Effect.scoped),
  );
});

describe("reading the root's files", () => {
  it.effect('rejects a ca.cert that has the PEM header but no readable certificate', () =>
    Effect.gen(function* unreadableCert() {
      const dir = yield* caDir;
      yield* Effect.promise(() =>
        writeFile(
          join(dir, 'bad.crt'),
          '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
        ),
      );
      const config = { ...testConfigJson, ca: { cert: 'bad.crt', key: 'ca.key' } };
      const error = yield* Effect.flip(
        decodeServerConfig(JSON.stringify(config), 'config.json', dir),
      );
      expect(error.message).toBe('config.json: ca.cert is not a readable certificate');
    }).pipe(Effect.scoped),
  );

  it.effect('reads the root from files relative to the config, and never echoes the key', () =>
    Effect.gen(function* caFiles() {
      const dir = yield* caDir;
      const config = yield* decodeServerConfig(JSON.stringify(testConfigJson), 'config.json', dir);
      expect(config.ca.cert).toContain('-----BEGIN CERTIFICATE-----');
      expect(Redacted.value(config.ca.key)).toContain('TESTKEYMATERIAL');
      const swapped = { ...testConfigJson, ca: { cert: 'ca.key', key: 'ca.key' } };
      const error = yield* Effect.flip(
        decodeServerConfig(JSON.stringify(swapped), 'config.json', dir),
      );
      expect(error.message).toContain(`ca.cert at ${join(dir, 'ca.key')} holds no PEM certificate`);
      expect(error.message).not.toContain('TESTKEYMATERIAL');
    }).pipe(Effect.scoped),
  );

  it.effect('reads WT_TUNNEL_SERVER_CONFIG when no --config is given', () =>
    Effect.gen(function* fromEnv() {
      const dir = yield* caDir;
      const absolute = {
        ...testConfigJson,
        ca: { cert: join(dir, 'ca.crt'), key: join(dir, 'ca.key') },
      };
      const config = yield* loadServerConfig(undefined, {
        WT_TUNNEL_SERVER_CONFIG: JSON.stringify(absolute),
      });
      expect(config.authHost).toBe('wt-auth.example.test');
      const missing = yield* Effect.flip(loadServerConfig(undefined, {}));
      expect(missing.message).toContain('WT_TUNNEL_SERVER_CONFIG');
    }).pipe(Effect.scoped),
  );
});

describe('the allow list', () => {
  it('admits listed emails and domains case-insensitively', () => {
    expect(isAllowed(testConfig.allow, 'someone@example.com', true)).toBe(true);
    expect(isAllowed(testConfig.allow, 'Dev@Team.Example.Test', true)).toBe(true);
  });

  it('refuses unverified emails, other emails and subdomains of listed domains', () => {
    expect(isAllowed(testConfig.allow, 'someone@example.com', false)).toBe(false);
    expect(isAllowed(testConfig.allow, 'other@example.com', true)).toBe(false);
    expect(isAllowed(testConfig.allow, 'dev@evil.team.example.test', true)).toBe(false);
    expect(isAllowed(testConfig.allow, 'dev@team.example.test.evil', true)).toBe(false);
  });
});
