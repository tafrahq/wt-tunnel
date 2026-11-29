import { X509Certificate } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Redacted } from 'effect';

import {
  creationEnv,
  deployDir,
  deployDirWith,
  listDir,
  prepareServerDir as run,
  readText,
  testRoot,
} from '../test/fixtures.ts';

const existingRoot = testRoot('existing');

describe('an existing root for a new server folder', () => {
  it.effect('is used when ca.crt and ca.key sit next to the deploy file', () =>
    Effect.gen(function* both() {
      const dir = yield* deployDir;
      const root = yield* existingRoot;
      yield* Effect.promise(async () => {
        await writeFile(join(dir, 'ca.crt'), root.cert);
        await writeFile(join(dir, 'ca.key'), root.key);
      });
      const server = yield* run(dir);
      expect(server.config.ca.cert).toBe(root.cert);
      expect(yield* readText(join(dir, '.server', 'ca.key'))).toBe(root.key);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is read from the deploy file's ca.cert and ca.key, relative to it", () =>
    Effect.gen(function* fromDeployFile() {
      const dir = yield* deployDirWith({ ca: { cert: 'keys/root.crt', key: 'keys/root.key' } });
      const root = yield* existingRoot;
      yield* Effect.promise(async () => {
        await mkdir(join(dir, 'keys'));
        await writeFile(join(dir, 'keys', 'root.crt'), root.cert);
        await writeFile(join(dir, 'keys', 'root.key'), root.key);
      });
      const server = yield* run(dir);
      expect(server.config.ca.cert).toBe(root.cert);
      expect(Redacted.value(server.config.ca.key)).toBe(root.key);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('an existing root for a new server folder, from the environment', () => {
  it.effect('takes its key from WT_CA_KEY', () =>
    Effect.gen(function* envKey() {
      const dir = yield* deployDir;
      const root = yield* existingRoot;
      yield* Effect.promise(() => writeFile(join(dir, 'ca.crt'), root.cert));
      const server = yield* run(dir, { env: { ...creationEnv, WT_CA_KEY: root.key } });
      expect(Redacted.value(server.config.ca.key)).toBe(root.key);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('stops the deploy when only one half exists, and nothing is written', () =>
    Effect.gen(function* onlyOne() {
      const certOnly = yield* deployDir;
      const root = yield* existingRoot;
      yield* Effect.promise(() => writeFile(join(certOnly, 'ca.crt'), root.cert));
      const noKey = yield* Effect.flip(run(certOnly));
      expect(noKey.message).toContain('but no key');
      expect(noKey.message).toContain('devices that trust the old one would not trust the new one');
      expect(yield* listDir(certOnly)).not.toContain('.server');
      const keyOnly = yield* Effect.flip(
        run(yield* deployDir, { env: { ...creationEnv, WT_CA_KEY: root.key } }),
      );
      expect(keyOnly.message).toContain('found the root key (WT_CA_KEY) but no certificate');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('a new root for a new server folder', () => {
  it.effect('is made, named after the tunnel host, when there is no root at all', () =>
    Effect.gen(function* neither() {
      const server = yield* run(yield* deployDir);
      expect(new X509Certificate(server.config.ca.cert).subject).toContain(
        'CN=wt-tunnel root (tunnel.example.test)',
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is named after the deploy file's ca.name when it sets one", () =>
    Effect.gen(function* named() {
      const server = yield* run(yield* deployDirWith({ ca: { name: 'Acme dev' } }));
      expect(new X509Certificate(server.config.ca.cert).subject).toContain(
        'CN=wt-tunnel root (Acme dev)',
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
