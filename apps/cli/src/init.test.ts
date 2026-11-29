import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { readText, tmpDir } from '../test/fixtures.ts';
import { decodeDeployConfig } from './config.ts';
import { placeholder, writeStarterConfig } from './init.ts';

describe('init', () => {
  it.effect('writes a starter that decodes once the placeholders are filled in', () =>
    Effect.gen(function* starter() {
      const dir = yield* tmpDir;
      yield* writeStarterConfig(dir);
      const text = yield* readText(join(dir, 'wt-tunnel.deploy.json'));
      const unfilled = yield* Effect.flip(decodeDeployConfig(text, 'starter'));
      expect(unfilled.message).toContain('starter is not a valid config');
      const filled = text
        .replace(`"app": "${placeholder}"`, '"app": "wt-tunnel-mine"')
        .replaceAll(placeholder, '0123456789abcdef0123456789abcdef');
      const config = yield* decodeDeployConfig(filled, 'starter');
      expect(config).toMatchObject({
        dns: [{ provider: 'cloudflare', zone: 'example.com' }],
        server: { app: 'wt-tunnel-mine', provider: 'flyio' },
        state: { provider: 'cloudflare' },
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    'lists the secrets a deploy needs, and ignores the server folder and Alchemy state',
    () =>
      Effect.gen(function* steps() {
        const dir = yield* tmpDir;
        const next = yield* writeStarterConfig(dir);
        for (const name of [
          'FLY_API_TOKEN',
          'CLOUDFLARE_API_TOKEN',
          'GOOGLE_CLIENT_ID',
          'GOOGLE_CLIENT_SECRET',
          '/api/auth/callback/google',
          'never commit it',
        ]) {
          expect(next).toContain(name);
        }
        expect(next).not.toContain('WT_CA_KEY');
        expect(yield* readText(join(dir, '.gitignore'))).toBe('.server/\n.alchemy/\n');
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('init next to existing files', () => {
  it.effect('adds only the lines an existing .gitignore lacks', () =>
    Effect.gen(function* gitignore() {
      const dir = yield* tmpDir;
      yield* Effect.promise(() => writeFile(join(dir, '.gitignore'), 'node_modules\n.server/'));
      yield* writeStarterConfig(dir);
      expect(yield* readText(join(dir, '.gitignore'))).toBe('node_modules\n.server/\n.alchemy/\n');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('never overwrites an existing deploy file', () =>
    Effect.gen(function* twice() {
      const dir = yield* tmpDir;
      yield* writeStarterConfig(dir);
      const error = yield* Effect.flip(writeStarterConfig(dir));
      expect(error.message).toContain('already exists');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
