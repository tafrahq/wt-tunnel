import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Redacted } from 'effect';

import {
  creationEnv,
  deployConfigJson,
  deployDir,
  deployDirWith,
  fakeAsk,
  listDir,
  modesOf,
  prepareServerDir,
  readText,
} from '../test/fixtures.ts';

const run = prepareServerDir;

describe('the folder the first deploy creates', () => {
  it.effect('is private, with the secrets readable by their owner only', () =>
    Effect.gen(function* create() {
      const dir = yield* deployDir;
      yield* run(dir);
      const folder = join(dir, '.server');
      expect(yield* listDir(folder)).toStrictEqual(['ca.crt', 'ca.key', 'wt-tunnel-server.json']);
      const files = ['', 'ca.crt', 'ca.key', 'wt-tunnel-server.json'];
      expect(yield* modesOf(files.map((name) => join(folder, name)))).toStrictEqual([
        0o700, 0o644, 0o600, 0o600,
      ]);
      const written: unknown = JSON.parse(yield* readText(join(folder, 'wt-tunnel-server.json')));
      expect(written).toMatchObject({ ca: { cert: 'ca.crt', key: 'ca.key' } });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    'holds the flags, the sign-in provider, and generated secrets of the right length',
    () =>
      Effect.gen(function* contents() {
        const { config } = yield* run(yield* deployDir);
        expect(config.domains).toStrictEqual(['dev.example.test']);
        expect(config.allow).toStrictEqual({
          emailDomains: ['team.example.test'],
          emails: ['someone@example.test'],
        });
        expect(Redacted.value(config.providers.google?.clientSecret ?? Redacted.make(''))).toBe(
          'client-secret',
        );
        // 32 random bytes as base64url, above both minimum lengths.
        for (const secret of [config.tunnelToken, config.authSecret]) {
          expect(Redacted.value(secret)).toMatch(/^[A-Za-z0-9_-]{43}$/u);
        }
        expect(Redacted.value(config.tunnelToken)).not.toBe(Redacted.value(config.authSecret));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('takes the tokens from the environment when they are set', () =>
    Effect.gen(function* fromEnv() {
      const env = {
        ...creationEnv,
        WT_AUTH_SECRET: 'auth-secret-0123456789abcdefghijklmnopq',
        WT_TUNNEL_SERVER_TOKEN: 'tunnel-token-0123456789',
      };
      const { config } = yield* run(yield* deployDir, { env });
      expect(Redacted.value(config.authSecret)).toBe(env.WT_AUTH_SECRET);
      expect(Redacted.value(config.tunnelToken)).toBe(env.WT_TUNNEL_SERVER_TOKEN);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('what the first deploy asks for', () => {
  it.effect('without a terminal, names every missing field and variable, and writes nothing', () =>
    Effect.gen(function* missingInputs() {
      const dir = yield* deployDirWith({ allow: undefined, domains: undefined });
      const error = yield* Effect.flip(run(dir, { env: {} }));
      for (const part of [
        'Add domains and allow to the deploy file.',
        'Set the client ID and secret of at least one sign-in provider (such as GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET) in the environment.',
        'https://auth.example.test/api/auth/callback/google',
        '/api/auth/callback/github',
        '/api/auth/callback/microsoft',
        '/api/auth/callback/cloudflare',
      ]) {
        expect(error.message).toContain(part);
      }
      expect(yield* listDir(dir)).toStrictEqual(['wt-tunnel.deploy.json']);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('at a terminal, still needs the domains and allow list in the deploy file', () =>
    Effect.gen(function* noSeeds() {
      const { ask, asked } = fakeAsk({});
      const dir = yield* deployDirWith({ allow: undefined, domains: undefined });
      const error = yield* Effect.flip(run(dir, { ask }));
      expect(error.message).toContain('Add domains and allow to the deploy file.');
      expect(asked).toHaveLength(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('at a terminal, asks only for the sign-in provider, the client secret hidden', () =>
    Effect.gen(function* prompts() {
      const { ask, asked } = fakeAsk({
        GITHUB_CLIENT_ID: 'asked-id',
        GITHUB_CLIENT_SECRET: 'asked-secret',
        'Sign-in providers': 'github',
      });
      const { config } = yield* run(yield* deployDir, { ask, env: {} });
      expect(config.allow).toStrictEqual(deployConfigJson.allow);
      expect(config.domains).toStrictEqual(deployConfigJson.domains);
      expect(config.providers.github?.clientId).toBe('asked-id');
      expect(Redacted.value(config.providers.github?.clientSecret ?? Redacted.make(''))).toBe(
        'asked-secret',
      );
      expect(config.providers.google).toBeUndefined();
      expect(asked).toContain('hidden: GITHUB_CLIENT_SECRET:');
      expect(asked).toHaveLength(3);
      expect(config.authHost).toBe('auth.example.test');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('the sign-in providers of a new folder', () => {
  it.effect('takes every provider set in the environment, and names a half-set one', () =>
    Effect.gen(function* several() {
      const env = {
        ...creationEnv,
        CLOUDFLARE_ACCESS_CLIENT_ID: 'cf-id',
        CLOUDFLARE_ACCESS_CLIENT_SECRET: 'cf-secret',
        CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'acme.cloudflareaccess.com',
        MICROSOFT_CLIENT_ID: 'ms-id',
        MICROSOFT_CLIENT_SECRET: 'ms-secret',
        MICROSOFT_TENANT_ID: 'tenant-1',
      };
      const { config } = yield* run(yield* deployDir, { env });
      expect(Object.keys(config.providers).toSorted()).toStrictEqual([
        'cloudflare',
        'google',
        'microsoft',
      ]);
      expect(config.providers.cloudflare?.teamDomain).toBe('acme.cloudflareaccess.com');
      expect(config.providers.microsoft?.tenantId).toBe('tenant-1');
      const half = yield* Effect.flip(
        run(yield* deployDir, { env: { GITHUB_CLIENT_ID: 'gh-id' } }),
      );
      expect(half.message).toContain('Set GITHUB_CLIENT_SECRET in the environment.');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('commands other than deploy', () => {
  it.effect('plan previews the folder without writing anything', () =>
    Effect.gen(function* preview() {
      const dir = yield* deployDir;
      const server = yield* run(dir, { missing: 'preview' });
      expect(server.files.map(({ name }) => name)).toStrictEqual([
        'ca.crt',
        'ca.key',
        'wt-tunnel-server.json',
      ]);
      expect(yield* listDir(dir)).toStrictEqual(['wt-tunnel.deploy.json']);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('fail without a server folder', () =>
    Effect.gen(function* requires() {
      const error = yield* Effect.flip(run(yield* deployDir, { missing: 'require' }));
      expect(error.message).toContain('has no server config; run wt-tunnel deploy');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('a later deploy', () => {
  it.effect("never rewrites the folder, whatever the deploy file's seeds say", () =>
    Effect.gen(function* second() {
      const dir = yield* deployDir;
      yield* run(dir);
      const file = join(dir, '.server', 'wt-tunnel-server.json');
      const before = yield* readText(file);
      const edited = { ...deployConfigJson, domains: ['other.example.test'] };
      yield* Effect.promise(() =>
        writeFile(join(dir, 'wt-tunnel.deploy.json'), JSON.stringify(edited)),
      );
      const again = yield* run(dir);
      expect(yield* readText(file)).toBe(before);
      expect(again.config.domains).toStrictEqual(['dev.example.test']);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('stops on an invalid folder before anything else', () =>
    Effect.gen(function* invalid() {
      const dir = yield* deployDir;
      yield* run(dir);
      const file = join(dir, '.server', 'wt-tunnel-server.json');
      const text = yield* readText(file);
      const widened = text.replace('"dev.example.test"', '"dev.example.test", "x.example.test"');
      yield* Effect.promise(() => writeFile(file, widened));
      const error = yield* Effect.flip(run(dir));
      expect(error.message).toContain('do not cover x.example.test');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
