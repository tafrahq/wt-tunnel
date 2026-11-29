import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { tmpDir } from '../test/fixtures.ts';
import { resolveBinary } from './binaries.ts';

const writeExecutable = async (file: string, mode = 0o755) => {
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, '#!/bin/sh\n');
  await chmod(file, mode);
};

/** A flag binary, a non-executable and an executable caddy on PATH, and a cached download. */
const layout = Effect.gen(function* makeLayout() {
  const dir = yield* tmpDir('wt-tunnel-server-binaries-');
  const files = {
    cached: join(dir, 'cache', 'caddy', '2.11.7', 'caddy'),
    flag: join(dir, 'mine', 'caddy'),
    notExecutable: join(dir, 'bin1', 'caddy'),
    onPath: join(dir, 'bin2', 'caddy'),
  };
  yield* Effect.promise(async () => {
    await writeExecutable(files.flag);
    await writeExecutable(files.notExecutable, 0o644);
    await writeExecutable(files.onPath);
    await writeExecutable(files.cached);
  });
  return { dir, files };
});

describe('resolving caddy and frps', () => {
  it.effect('takes the flag, else the first executable on PATH, else the cached download', () =>
    Effect.gen(function* resolveInOrder() {
      const { dir, files } = yield* layout;
      const path = [join(dir, 'missing'), join(dir, 'bin1'), join(dir, 'bin2')].join(':');
      const cacheDir = join(dir, 'cache');

      expect(yield* resolveBinary('caddy', files.flag, { cacheDir, path })).toBe(files.flag);
      expect(yield* resolveBinary('caddy', undefined, { cacheDir, path })).toBe(files.onPath);
      expect(yield* resolveBinary('caddy', undefined, { cacheDir, path: join(dir, 'bin1') })).toBe(
        files.cached,
      );
    }),
  );

  it.effect('rejects a flag that names no executable file', () =>
    Effect.gen(function* rejectFlag() {
      const { dir, files } = yield* layout;
      const search = { cacheDir: join(dir, 'cache'), path: '' };

      const error = yield* Effect.flip(resolveBinary('frps', files.notExecutable, search));

      expect(error.message).toBe(`--frps ${files.notExecutable} is not an executable file`);
    }),
  );
});
