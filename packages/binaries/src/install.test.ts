import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect, Record } from 'effect';

import { caddyPin } from './caddy.ts';
import { frpPin } from './frp.ts';
import { installTarballEntry, tarballFor } from './install.ts';

const frpcBody = '#!/bin/sh\necho fake frpc\n';
const url = 'https://example.test/frp.tar.gz';
const pin = frpPin('frpc');

/** A fresh directory, deleted when the test's scope closes. */
const tmpDir = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(process.env.TMPDIR ?? '/var/tmp', 'wt-tunnel-binaries-'))),
  (dir) => Effect.promise(() => rm(dir, { force: true, recursive: true })),
);

const packTarball = (dir: string) =>
  Effect.callback<void>((resume) => {
    const args = ['-czf', 'release.tar.gz', 'frp_0.71.1_linux_amd64'];
    execFile('tar', args, { cwd: dir }, (failure: unknown) => {
      resume(failure === null ? Effect.void : Effect.die(failure));
    });
  });

/** A tarball laid out like frp's releases, made by the system tar. */
const releaseTarball = (files: Readonly<Record<string, string>>) =>
  Effect.gen(function* packWithTar() {
    const dir = yield* tmpDir;
    yield* Effect.promise(async () => {
      await mkdir(join(dir, 'frp_0.71.1_linux_amd64'));
      await Promise.all(
        Record.collect(files, (name, body) =>
          writeFile(join(dir, 'frp_0.71.1_linux_amd64', name), body),
        ),
      );
    });
    yield* packTarball(dir);
    const bytes = yield* Effect.promise(() => readFile(join(dir, 'release.tar.gz')));
    return { bytes, destination: join(dir, 'cache', 'frpc') };
  });

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('installing a pinned executable', () => {
  it.effect('installs only the named file, executable, from a tarball whose SHA-256 matches', () =>
    Effect.gen(function* installMatching() {
      const { bytes, destination } = yield* releaseTarball({
        frpc: frpcBody,
        'frpc.toml': 'not this',
        frps: 'nor this',
      });

      yield* installTarballEntry(pin, {
        destination,
        download: () => Promise.resolve(bytes),
        tarball: { sha256: sha256(bytes), url },
      });

      const { mode } = yield* Effect.promise(() => stat(destination));
      expect(yield* Effect.promise(() => readFile(destination, 'utf8'))).toBe(frpcBody);
      expect(mode & 0o111).toBe(0o111);
    }),
  );

  it.effect('rejects a tarball whose SHA-256 differs and installs nothing', () =>
    Effect.gen(function* installTampered() {
      const { bytes, destination } = yield* releaseTarball({ frpc: frpcBody });
      const tarball = { sha256: sha256(Buffer.from('the real release')), url };

      const error = yield* Effect.flip(
        installTarballEntry(pin, { destination, download: () => Promise.resolve(bytes), tarball }),
      );

      expect(error.message).toContain(`expected ${tarball.sha256}`);
      yield* Effect.promise(() => expect(access(destination)).rejects.toThrow('ENOENT'));
    }),
  );
});

describe('the frp pin', () => {
  it.effect('pins frp for Linux and macOS on amd64 and arm64 only', () =>
    Effect.sync(() => {
      expect(tarballFor(frpPin('frps'), 'linux', 'x64')?.url).toBe(
        'https://github.com/fatedier/frp/releases/download/v0.71.1/frp_0.71.1_linux_amd64.tar.gz',
      );
      expect(tarballFor(pin, 'darwin', 'arm64')?.sha256).toBe(
        'd15d0324b99e14619c9aa46e37f6db588c06a09be4bc6f7948890b6b61077842',
      );
      expect(tarballFor(pin, 'win32', 'x64')).toBeUndefined();
      expect(tarballFor(pin, 'linux', 'ia32')).toBeUndefined();
    }),
  );
});

describe('the Caddy pin', () => {
  it.effect('names the release tarball for each platform the way Caddy publishes it', () =>
    Effect.sync(() => {
      expect(tarballFor(caddyPin, 'darwin', 'arm64')?.url).toBe(
        'https://github.com/caddyserver/caddy/releases/download/v2.11.7/caddy_2.11.7_mac_arm64.tar.gz',
      );
      expect(tarballFor(caddyPin, 'linux', 'x64')?.sha256).toBe(
        '727b91701a392de6ebc5027509f548bf39979e5216340d0faed8fa5e69c84f8b',
      );
      expect(tarballFor(caddyPin, 'win32', 'x64')).toBeUndefined();
    }),
  );
});
