import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { deployConfigJson, testRoot, tmpDir } from '../test/fixtures.ts';
import { decodeDeployConfig } from './config.ts';
import { readServerDir } from './server-dir.ts';
import { guestMode, machineFileOf, secretNameOf } from './uploads.ts';

const serverConfig = {
  allow: { emails: ['someone@example.test'] },
  authHost: 'auth.example.test',
  authSecret: 'auth-secret-0123456789abcdefghijklmnopq',
  ca: { cert: 'ca.crt', key: 'ca.key' },
  domains: ['dev.example.test'],
  providers: { google: { clientId: 'client-id', clientSecret: 'client-secret-value' } },
  tunnelToken: 'tunnel-token-0123456789',
};

const deployWith = (overrides: Readonly<Record<string, unknown>> = {}) =>
  decodeDeployConfig(JSON.stringify({ ...deployConfigJson, ...overrides }), 'deploy.json');
const deploy = deployWith();

/** A server folder as deploy writes it, with `config` as its server config. */
const folder = (config: Readonly<Record<string, unknown>> = serverConfig, key?: string) =>
  Effect.gen(function* makeFolder() {
    const dir = join(yield* tmpDir, '.server');
    const root = yield* testRoot('t');
    const { cert } = root;
    yield* Effect.promise(async () => {
      await mkdir(dir, { mode: 0o700 });
      await writeFile(join(dir, 'ca.crt'), cert, { mode: 0o644 });
      await writeFile(join(dir, 'ca.key'), key ?? root.key, { mode: 0o600 });
      await writeFile(join(dir, 'wt-tunnel-server.json'), JSON.stringify(config), { mode: 0o600 });
    });
    return dir;
  });

const problemsOf = (dir: string, deployOverrides: Readonly<Record<string, unknown>> = {}) =>
  deployWith(deployOverrides).pipe(
    Effect.flatMap((config) => Effect.flip(readServerDir(dir, config))),
    Effect.map(({ message }: { readonly message: string }) => message),
  );

describe('a valid server folder', () => {
  it.effect('decodes, and uploads every file as it is, extra files included', () =>
    Effect.gen(function* valid() {
      const dir = yield* folder();
      yield* Effect.promise(async () => {
        await writeFile(join(dir, 'notes.txt'), 'hello\n');
        await chmod(join(dir, 'notes.txt'), 0o640);
      });
      const server = yield* readServerDir(dir, yield* deploy);
      expect(server.config.domains).toStrictEqual(['dev.example.test']);
      expect(server.unreferenced).toStrictEqual(['notes.txt']);
      const uploads = server.files;
      expect(uploads.map(({ name }) => name)).toStrictEqual([
        'ca.crt',
        'ca.key',
        'notes.txt',
        'wt-tunnel-server.json',
      ]);
      const notes = uploads.find(({ name }) => name === 'notes.txt');
      expect(Buffer.from(notes?.base64 ?? '', 'base64').toString()).toBe('hello\n');
      expect(server.files.map(({ mode, name }) => [name, mode])).toStrictEqual([
        ['ca.crt', 0o644],
        ['ca.key', 0o600],
        ['notes.txt', 0o640],
        ['wt-tunnel-server.json', 0o600],
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it('maps each file to its own secret and a read-only path on the Machine', () => {
    expect(machineFileOf('wt-tunnel-server.json')).toStrictEqual({
      guestPath: '/etc/wt-tunnel-server/wt-tunnel-server.json',
      mode: guestMode,
      secretName: 'WT_TUNNEL_FILE_WT_TUNNEL_SERVER_JSON',
    });
    expect(guestMode).toBe(0o444);
    expect(secretNameOf('ca.key')).toBe('WT_TUNNEL_FILE_CA_KEY');
  });
});

describe('an invalid server folder stops the deploy', () => {
  it.effect('lists every schema problem, without echoing a secret', () =>
    Effect.gen(function* schema() {
      const { authHost: _host, ...withoutHost } = serverConfig;
      const message = yield* problemsOf(yield* folder({ ...withoutHost, authSecret: 'short' }));
      expect(message).toContain('wt-tunnel-server.json is not a valid server config');
      expect(message).toContain('["authHost"]');
      expect(message).toContain('["authSecret"]');
      expect(message).not.toContain('client-secret-value');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('names a domain the root does not cover', () =>
    Effect.gen(function* uncovered() {
      const message = yield* problemsOf(
        yield* folder({ ...serverConfig, domains: ['dev.example.test', 'more.example.test'] }),
      );
      expect(message).toContain(
        "ca.cert's name constraints (dev.example.test) do not cover more.example.test",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('names a key that is not the certificate’s', () =>
    Effect.gen(function* mismatch() {
      const other = yield* testRoot('other');
      const message = yield* problemsOf(yield* folder(serverConfig, other.key));
      expect(message).toContain('ca.key is not the key of ca.cert');
      expect(message).not.toContain('PRIVATE KEY');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('an invalid server folder also stops it', () => {
  it.effect('names DNS names no zone covers, and a sign-in host under a dev domain', () =>
    Effect.gen(function* names() {
      const elsewhere = { authHost: 'auth.elsewhere.test' };
      const outside = yield* problemsOf(
        yield* folder({ ...serverConfig, ...elsewhere }),
        elsewhere,
      );
      expect(outside).toContain("no dns entry's zone covers auth.elsewhere.test");
      const underDev = { authHost: 'auth.dev.example.test' };
      const underDomain = yield* problemsOf(
        yield* folder({ ...serverConfig, ...underDev }),
        underDev,
      );
      expect(underDomain).toContain(
        'authHost auth.dev.example.test sits under the dev domain dev.example.test',
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe('a server folder that disagrees with the deploy file or its root', () => {
  it.effect('says how to cover a dev domain the root leaves out', () =>
    Effect.gen(function* newDomain() {
      const domains = ['dev.example.test', 'test.example.test'];
      const message = yield* problemsOf(yield* folder({ ...serverConfig, domains }));
      expect(message).toContain('do not cover test.example.test');
      expect(message).toContain(
        'make a new root with wt-tunnel ca create --force, deploy, then trust the new root on each device from https://auth.example.test/ca',
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("names a sign-in host other than the deploy file's", () =>
    Effect.gen(function* otherHost() {
      const message = yield* problemsOf(yield* folder(), { authHost: 'login.example.test' });
      expect(message).toContain(
        'authHost is auth.example.test in the server folder but login.example.test in the deploy file',
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect('refuses root files outside the folder, readable secrets, and subfolders', () =>
    Effect.gen(function* files() {
      const outside = yield* problemsOf(
        yield* folder({ ...serverConfig, ca: { cert: '../ca.crt', key: 'ca.key' } }),
      );
      expect(outside).toContain('ca.cert must name a file in');
      const readable = yield* folder();
      yield* Effect.promise(() => chmod(join(readable, 'wt-tunnel-server.json'), 0o644));
      expect(yield* problemsOf(readable)).toContain(
        'wt-tunnel-server.json holds secrets but others may read it: chmod 600 it',
      );
      const nested = yield* folder();
      yield* Effect.promise(() => mkdir(join(nested, 'sub')));
      expect(yield* problemsOf(nested)).toContain('is not a file');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
