import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { Effect, Schema } from 'effect';

import { Port } from './domain.ts';
import { errorCode } from './errno.ts';
import { pathExists } from './files.ts';

/**
 * Below Linux's ephemeral range (32768-60999), so the kernel never hands these ports to outgoing
 * connections.
 */
const portRange = { first: 20_000, last: 29_999 } as const;
/** How many ports `portRange` holds, both ends included. */
const portCount = 10_000;
/** A stale claim is deleted once and the create retried; a second loss means someone else won. */
const claimAttempts = 2;
const loopback = '127.0.0.1';

type Claim =
  | { readonly _tag: 'claimed' }
  | { readonly _tag: 'ours' }
  | { readonly _tag: 'taken'; readonly owner: string };

/** One claim attempt either settles the claim or deletes a stale one so the next can retry. */
type Attempt = Claim | { readonly _tag: 'staleRemoved' };

/** The part of an owner's state.json that says which ports it still uses. */
const PortsByApp = Schema.Record(Schema.String, Schema.Number);
const OwnerState = Schema.fromJsonString(Schema.Struct({ ports: Schema.optionalKey(PortsByApp) }));

/**
 * One file per reserved port, shared by every worktree of every repo for this user. The file holds
 * the owning worktree's directory. Only files, no daemon.
 */
const reservationsDir = () => {
  const base =
    process.env.WT_TUNNEL_STATE_DIR ??
    join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'wt-tunnel');
  return join(base, 'ports');
};

/** Exclusive create is the lock: of two worktrees claiming one port, exactly one wins. */
const createExclusive = async (file: string, owner: string) => {
  try {
    await writeFile(file, owner, { flag: 'wx' });
    return true;
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') {
      throw error;
    }
    return false;
  }
};

/**
 * A claim whose owner directory is gone, or whose owner's state no longer lists the port, is left
 * over from a worktree deleted without `remove`.
 */
const isStale = (owner: string, port: number) =>
  Effect.gen(function* ownerStillUsesPort() {
    if (!(yield* Effect.promise(() => pathExists(owner)))) {
      return true;
    }
    return yield* Effect.tryPromise(() =>
      readFile(join(owner, '.wt-tunnel', 'state.json'), 'utf8'),
    ).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(OwnerState)),
      Effect.map((state) => !Object.values(state.ports ?? {}).includes(port)),
      // No readable state yet: the owner may be mid-add, so keep its claim.
      Effect.orElseSucceed(() => false),
    );
  });

const readOwner = (file: string) => Effect.promise(() => readFile(file, 'utf8'));

const attemptClaim = (file: string, port: number, owner: string): Effect.Effect<Attempt> =>
  Effect.gen(function* createOrInspect() {
    if (yield* Effect.promise(() => createExclusive(file, owner))) {
      return { _tag: 'claimed' };
    }
    const current = yield* readOwner(file);
    if (current === owner) {
      return { _tag: 'ours' };
    }
    if (!(yield* isStale(current, port))) {
      return { _tag: 'taken', owner: current };
    }
    yield* Effect.promise(() => unlink(file));
    return { _tag: 'staleRemoved' };
  });

const claim = (dir: string, port: number, owner: string): Effect.Effect<Claim> =>
  Effect.gen(function* claimPortFile() {
    yield* Effect.promise(() => mkdir(dir, { recursive: true }));
    const file = join(dir, String(port));
    for (let attempt = 0; attempt < claimAttempts; attempt++) {
      const result = yield* attemptClaim(file, port, owner);
      if (result._tag !== 'staleRemoved') {
        return result;
      }
    }
    return { _tag: 'taken', owner: yield* readOwner(file) };
  });

const unlinkIfOwned = async (file: string, owner: string) => {
  try {
    if ((await readFile(file, 'utf8')) === owner) {
      await unlink(file);
    }
  } catch {
    // Released concurrently.
  }
};

/** Releases this owner's claims, except the ports it still uses. */
const release = (dir: string, owner: string, keep: readonly number[] = []) =>
  Effect.gen(function* releaseOwnedFiles() {
    if (!(yield* Effect.promise(() => pathExists(dir)))) {
      return;
    }
    for (const name of yield* Effect.promise(() => readdir(dir))) {
      if (!keep.includes(Number(name))) {
        yield* Effect.promise(() => unlinkIfOwned(join(dir, name), owner));
      }
    }
  });

const isListening = (port: number) =>
  Effect.callback<boolean>((resume) => {
    const server = createServer();
    server.once('error', () => {
      resume(Effect.succeed(true));
    });
    server.listen(port, loopback, () => {
      server.close(() => {
        resume(Effect.succeed(false));
      });
    });
  });

/** Claims `port` unless another worktree holds it or some program already listens on it. */
const reserveIfFree = (dir: string, owner: string, port: number) =>
  Effect.gen(function* claimUnlessBusy() {
    const result = yield* claim(dir, port, owner);
    if (result._tag === 'taken') {
      return false;
    }
    if (result._tag === 'claimed' && (yield* isListening(port))) {
      yield* Effect.promise(() => unlink(join(dir, String(port))));
      return false;
    }
    return true;
  });

/**
 * Reserves a port nobody has claimed and nothing is listening on, starting from a random point in
 * the range so concurrent worktrees rarely contend.
 */
const allocate = (dir: string, owner: string, avoid: readonly number[]) =>
  Effect.gen(function* firstFreePort() {
    const start = Math.floor(Math.random() * portCount);
    for (let index = 0; index < portCount; index++) {
      const port = portRange.first + ((start + index) % portCount);
      if (!avoid.includes(port) && (yield* reserveIfFree(dir, owner, port))) {
        return Port.make(port);
      }
    }
    return yield* Effect.die(
      new Error(`every port in ${portRange.first}-${portRange.last} is reserved`),
    );
  });

export { allocate, claim, portRange, release, reservationsDir };
