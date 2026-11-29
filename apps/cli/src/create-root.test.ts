import { X509Certificate } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import {
  creationEnv,
  deployDir,
  deployDirWith,
  listDir,
  modesOf,
  noTerminal,
  readText,
  tmpDir,
} from '../test/fixtures.ts';
import { loadDeployConfig } from './config.ts';
import { createRoot } from './create-root.ts';
import type { CreateRootInput } from './create-root.ts';
import { serverDirFor } from './prepare.ts';

const create = (dir: string, input: Partial<CreateRootInput> = {}) =>
  createRoot({ deployFile: join(dir, 'wt-tunnel.deploy.json'), force: false, ...input });

const subjectOf = (file: string) =>
  readText(file).pipe(Effect.map((pem) => new X509Certificate(pem).subject));

describe('ca create', () => {
  it.effect("writes into the deploy file's server folder, named after the tunnel host", () =>
    Effect.gen(function* defaults() {
      const dir = yield* deployDir;
      const { cert, key } = yield* create(dir);
      const folder = join(dir, '.server');
      expect([cert, key]).toStrictEqual([join(folder, 'ca.crt'), join(folder, 'ca.key')]);
      expect(yield* modesOf([folder, cert, key])).toStrictEqual([0o700, 0o644, 0o600]);
      expect(yield* subjectOf(cert)).toBe('O=wt-tunnel\nCN=wt-tunnel root (tunnel.example.test)');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is named after the deploy file's ca.name when it sets one", () =>
    Effect.gen(function* named() {
      const { cert } = yield* create(yield* deployDirWith({ ca: { name: 'Acme dev' } }));
      expect(yield* subjectOf(cert)).toContain('CN=wt-tunnel root (Acme dev)');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('ca create with a root or a config already there', () => {
  it.effect('refuses to replace a root without --force, and explains why', () =>
    Effect.gen(function* refuse() {
      const dir = yield* deployDir;
      const first = yield* create(dir);
      const before = yield* readText(first.cert);
      const error = yield* Effect.flip(create(dir));
      expect(error.message).toContain('already exist');
      expect(error.message).toContain('every device that trusts it must trust the new one');
      expect(yield* readText(first.cert)).toBe(before);
      yield* create(dir, { force: true });
      expect(yield* readText(first.cert)).not.toBe(before);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('takes the domains from the server config, and writes where its ca points', () =>
    Effect.gen(function* fromConfig() {
      const dir = yield* deployDir;
      const folder = join(dir, '.server');
      yield* Effect.promise(async () => {
        await mkdir(folder);
        await writeFile(
          join(folder, 'wt-tunnel-server.json'),
          JSON.stringify({
            allow: { emails: ['someone@example.test'] },
            authHost: 'auth.example.test',
            authSecret: 'auth-secret-0123456789abcdefghijklmnopq',
            ca: { cert: 'root.crt', key: 'root.key' },
            domains: ['dev.example.test', 'more.example.test'],
            providers: { google: { clientId: 'id', clientSecret: 'secret' } },
            tunnelToken: 'tunnel-token-0123456789',
          }),
        );
      });
      const { cert, domains } = yield* create(dir);
      expect(cert).toBe(join(folder, 'root.crt'));
      expect(domains).toStrictEqual(['dev.example.test', 'more.example.test']);
      expect(yield* listDir(folder)).toStrictEqual([
        'root.crt',
        'root.key',
        'wt-tunnel-server.json',
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('ca create, then deploy', () => {
  it.effect("takes the deploy file's domains, and fails without them or a deploy file", () =>
    Effect.gen(function* domains() {
      const made = yield* create(yield* deployDirWith({ domains: ['a.example.test'] }));
      expect(made.domains).toStrictEqual(['a.example.test']);
      for (const dir of [yield* deployDirWith({ domains: undefined }), yield* tmpDir]) {
        const error = yield* Effect.flip(create(dir));
        expect(error.message).toContain('add "domains" to wt-tunnel.deploy.json');
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('leaves the files where the first deploy picks them up', () =>
    Effect.gen(function* thenDeploy() {
      const dir = yield* deployDir;
      const { cert } = yield* create(dir);
      const pem = yield* readText(cert);
      const loaded = yield* loadDeployConfig(join(dir, 'wt-tunnel.deploy.json'));
      const server = yield* serverDirFor({
        ask: noTerminal,
        env: creationEnv,
        loaded,
        missing: 'create',
      });
      expect(server.config.ca.cert).toBe(pem);
      expect(yield* listDir(join(dir, '.server'))).toStrictEqual([
        'ca.crt',
        'ca.key',
        'wt-tunnel-server.json',
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
