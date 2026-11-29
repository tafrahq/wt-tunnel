import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { Server } from 'node:net';
import { join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { tmpDir } from '../test/fixtures.ts';
import { allocate, claim, portRange, release } from './ports.ts';

const tmp = tmpDir('wt-tunnel-ports-');

const claimEveryPortTimeout = 30_000;

const readText = (file: string) => Effect.promise(() => readFile(file, 'utf8'));
const claimOwner = (dir: string, port: number) => readText(join(dir, String(port)));

const worktreeWithoutState = tmp;

const worktreeWithState = (ports: Readonly<Record<string, number>>) =>
  Effect.gen(function* writeStateFile() {
    const dir = yield* tmp;
    yield* Effect.promise(() => mkdir(join(dir, '.wt-tunnel')));
    yield* Effect.promise(() =>
      writeFile(join(dir, '.wt-tunnel', 'state.json'), JSON.stringify({ ports })),
    );
    return dir;
  });

const listenOn = (port: number) =>
  Effect.acquireRelease(
    Effect.callback<Server>((resume) => {
      const server = createServer();
      server.listen(port, '127.0.0.1', () => {
        resume(Effect.succeed(server));
      });
    }),
    (server) => Effect.sync(() => server.close()),
  );

describe('claiming a port', () => {
  it.effect(
    'gives a port to exactly one live worktree, and keeps it while that worktree is stopped',
    () =>
      Effect.gen(function* claimTwiceThenCompete() {
        const dir = yield* tmp;
        const featX = yield* worktreeWithState({ app: 20_001 });
        const featY = yield* worktreeWithState({});

        expect(yield* claim(dir, 20_001, featX)).toStrictEqual({ _tag: 'claimed' });
        expect(yield* claim(dir, 20_001, featX)).toStrictEqual({ _tag: 'ours' });
        expect(yield* claim(dir, 20_001, featY)).toStrictEqual({ _tag: 'taken', owner: featX });
        expect(yield* claimOwner(dir, 20_001)).toBe(featX);
      }),
  );

  it.effect('reclaims a port whose owner was deleted without remove, or no longer lists it', () =>
    Effect.gen(function* reclaimStale() {
      const dir = yield* tmp;
      const gone = yield* worktreeWithState({ app: 20_002 });
      const moved = yield* worktreeWithState({ app: 29_999 });
      yield* claim(dir, 20_002, gone);
      yield* claim(dir, 20_003, moved);
      yield* Effect.promise(() => rm(gone, { recursive: true }));

      const featY = yield* worktreeWithState({});
      expect(yield* claim(dir, 20_002, featY)).toStrictEqual({ _tag: 'claimed' });
      expect(yield* claim(dir, 20_003, featY)).toStrictEqual({ _tag: 'claimed' });
    }),
  );

  it.effect('keeps the claim of a worktree that exists but has no state yet (mid-add)', () =>
    Effect.gen(function* keepMidAdd() {
      const dir = yield* tmp;
      const adding = yield* worktreeWithoutState;
      const newcomer = yield* worktreeWithState({});
      yield* claim(dir, 20_004, adding);
      expect(yield* claim(dir, 20_004, newcomer)).toMatchObject({ _tag: 'taken' });
    }),
  );
});

describe('releasing claims', () => {
  it.effect('drops only the owner’s claims, except the ports it keeps', () =>
    Effect.gen(function* releaseExceptKept() {
      const dir = yield* tmp;
      const featX = yield* worktreeWithState({ api: 20_006, app: 20_005 });
      const featY = yield* worktreeWithState({ app: 20_007 });
      yield* claim(dir, 20_005, featX);
      yield* claim(dir, 20_006, featX);
      yield* claim(dir, 20_007, featY);

      yield* release(dir, featX, [20_006]);

      expect(yield* claim(dir, 20_005, featY)).toStrictEqual({ _tag: 'claimed' });
      expect(yield* claim(dir, 20_006, featY)).toMatchObject({ _tag: 'taken', owner: featX });
      expect(yield* claim(dir, 20_007, featY)).toStrictEqual({ _tag: 'ours' });
    }),
  );
});

describe('allocating a port', () => {
  it.effect('returns an unreserved port in the range that nothing listens on', () =>
    Effect.gen(function* allocateOne() {
      const dir = yield* tmp;
      const owner = yield* worktreeWithState({});
      const port = yield* allocate(dir, owner, []);
      expect(port).toBeGreaterThanOrEqual(portRange.first);
      expect(port).toBeLessThanOrEqual(portRange.last);
      expect(yield* claimOwner(dir, port)).toBe(owner);
    }),
  );

  it.effect(
    'skips a port that some other program is listening on, without keeping its claim',
    () =>
      Effect.scoped(
        Effect.gen(function* skipBusyPort() {
          const dir = yield* tmp;
          const owner = yield* worktreeWithState({});
          const other = yield* worktreeWithoutState;
          const busy = portRange.first;
          const free = portRange.first + 1;
          yield* listenOn(busy);
          const taken = Array.from(
            { length: portRange.last - free },
            (_unused, index) => free + 1 + index,
          );
          yield* Effect.forEach(taken, (port) => claim(dir, port, other), { concurrency: 64 });

          expect(yield* allocate(dir, owner, [])).toBe(free);
          expect(yield* claim(dir, busy, other)).toStrictEqual({ _tag: 'claimed' });
        }),
      ),
    // Claims all 10,000 ports on disk: about 1-4 s alone, more beside the other test files.
    claimEveryPortTimeout,
  );
});
