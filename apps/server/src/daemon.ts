import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { Effect, Option } from 'effect';

import { ServerError } from './errors.ts';

/** Signal 0 checks that a process exists without touching it. */
const probeSignal = 0;
const firstPid = 1;
const logTailLines = 30;
const startupTimeout = '60 seconds';
const stopPollInterval = '100 millis';
/** Longer than the supervisor's own 10 s grace for its children. */
const stopPolls = 150;
const killPolls = 20;

/** The message a detached server sends its parent over IPC once every port accepts connections. */
const readyMessage = 'ready';

/** Where a detached server keeps its pid file and log. */
interface StateDir {
  readonly dir: string;
  readonly log: string;
  readonly pid: string;
}

type ServerStatus =
  | { readonly _tag: 'running'; readonly pid: number; readonly since: Date }
  | { readonly _tag: 'stale'; readonly pid: number }
  | { readonly _tag: 'stopped' };

/** `--state-dir`, else WT_TUNNEL_SERVER_STATE_DIR, else `$XDG_STATE_HOME/wt-tunnel-server`. */
const stateDirOf = (
  flag: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): StateDir => {
  const stateHome = env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state');
  const dir = resolve(
    flag ?? env.WT_TUNNEL_SERVER_STATE_DIR ?? join(stateHome, 'wt-tunnel-server'),
  );
  return { dir, log: join(dir, 'server.log'), pid: join(dir, 'server.pid') };
};

const errorCode = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

/** EPERM means the process exists but belongs to someone else. */
const exists = (pid: number) => {
  try {
    process.kill(pid, probeSignal);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
};

const psArgs = (pid: number) =>
  Effect.callback<string>((resume) => {
    execFile('ps', ['-o', 'args=', '-p', String(pid)], (failure: unknown, stdout) => {
      resume(Effect.succeed(failure === null ? stdout : ''));
    });
  });

/**
 * A pid file can outlive its process and the pid can be reused, so a pid only counts as ours while
 * its argv still names this state dir. The detached server is started with `--state-dir <dir>`.
 */
const ownedBy = (pid: number, state: StateDir) =>
  psArgs(pid).pipe(
    Effect.map((args) => `${args.trimEnd()} `.includes(`--state-dir ${state.dir} `)),
  );

/** The file's text, or '' if it cannot be read. */
const readOrEmpty = (file: string) =>
  Effect.tryPromise(() => readFile(file, 'utf8')).pipe(Effect.orElseSucceed(() => ''));

/** The pid a pid file names, if it names one. */
const parsePid = (text: string) => {
  const pid = Number(text.trim());
  return Number.isInteger(pid) && pid >= firstPid ? pid : undefined;
};

const serverStatus = (state: StateDir): Effect.Effect<ServerStatus> =>
  Effect.gen(function* readPidFile() {
    const pid = parsePid(yield* readOrEmpty(state.pid));
    if (pid === undefined) {
      return { _tag: 'stopped' };
    }
    if (!exists(pid) || !(yield* ownedBy(pid, state))) {
      return { _tag: 'stale', pid };
    }
    const { mtime } = yield* Effect.promise(() => stat(state.pid));
    return { _tag: 'running', pid, since: mtime };
  });

/** Fails when another server already runs from this state dir; the caller itself does not count. */
const refuseIfRunning = (state: StateDir) =>
  Effect.gen(function* checkPidFile() {
    const current = yield* serverStatus(state);
    if (current._tag === 'running' && current.pid !== process.pid) {
      yield* new ServerError({
        message: `already running (pid ${current.pid}, log ${state.log}). Run wt-tunnel-server stop first.`,
      });
    }
  });

const logSize = (log: string) =>
  Effect.tryPromise(() => stat(log)).pipe(
    Effect.map(({ size }: { readonly size: number }) => size),
    Effect.orElseSucceed(() => 0),
  );

/** The log's last lines written since byte `from`, so an earlier run's lines are left out. */
const logTail = (log: string, from: number) =>
  readOrEmpty(log).pipe(
    Effect.map((text) =>
      Buffer.from(text)
        .subarray(from)
        .toString()
        .trimEnd()
        .split('\n')
        .slice(-logTailLines)
        .join('\n'),
    ),
  );

/**
 * Runs this CLI again with `args` in a new session, its output appended to the log. The child holds
 * its own copy of the log descriptor, so ours is closed right away.
 */
const spawnServer = (state: StateDir, args: readonly string[]) =>
  Effect.acquireUseRelease(
    Effect.promise(() => open(state.log, 'a')),
    (handle: Readonly<FileHandle>) =>
      Effect.promise(async () => {
        await handle.write(`--- wt-tunnel-server start, ${new Date().toISOString()} ---\n`);
        const [script = ''] = process.argv.slice(1);
        return spawn(process.execPath, [...process.execArgv, script, ...args], {
          detached: true,
          stdio: ['ignore', handle.fd, handle.fd, 'ipc'],
        });
      }),
    (handle: Readonly<FileHandle>) => Effect.promise(() => handle.close()),
  );

type Startup = { readonly _tag: 'exited'; readonly reason: string } | { readonly _tag: 'ready' };

/** Waits for the child's ready message, or for it to exit first. */
const startup = (child: ChildProcess) =>
  Effect.callback<Startup>((resume) => {
    child.on('message', (message) => {
      if (message === readyMessage) {
        resume(Effect.succeed({ _tag: 'ready' }));
      }
    });
    child.once('error', (error: Readonly<Error>) => {
      resume(Effect.succeed({ _tag: 'exited', reason: error.message }));
    });
    child.once('exit', (code, signal) => {
      resume(Effect.succeed({ _tag: 'exited', reason: `code ${code} signal ${signal}` }));
    });
  });

/** The detached server leads its own process group, which holds Caddy and frps too. */
const groupExists = (pid: number) => exists(-pid);

const waitForGroupExit = (pid: number, polls: number) =>
  Effect.gen(function* poll() {
    for (let count = 0; count < polls && groupExists(pid); count++) {
      yield* Effect.sleep(stopPollInterval);
    }
    return !groupExists(pid);
  });

/** SIGTERM to the server, then SIGKILL to its whole group if any of it outlives the grace period. */
const terminate = (pid: number) =>
  Effect.gen(function* termThenKill() {
    process.kill(pid, 'SIGTERM');
    if (yield* waitForGroupExit(pid, stopPolls)) {
      return;
    }
    process.kill(-pid, 'SIGKILL');
    if (!(yield* waitForGroupExit(pid, killPolls))) {
      yield* new ServerError({ message: `process group ${pid} survived SIGKILL` });
    }
  });

const startFailed = (state: StateDir, from: number, reason: string) =>
  Effect.gen(function* removePidFileAndReport() {
    yield* Effect.promise(() => rm(state.pid, { force: true }));
    const tail = yield* logTail(state.log, from);
    return yield* new ServerError({
      message: `the server did not start (${reason}). Last log lines (${state.log}):\n${tail}`,
    });
  });

/**
 * Waits for the ready message, and yields why the server did not start if it does not arrive. A
 * server that is not ready in time is stopped.
 */
const awaitReady = (child: ChildProcess, pid: number) =>
  Effect.gen(function* readyExitedOrTimedOut() {
    const outcome = yield* Effect.timeoutOption(startup(child), startupTimeout);
    if (Option.isNone(outcome)) {
      yield* terminate(pid);
      return Option.some(`not ready after ${startupTimeout}`);
    }
    if (outcome.value._tag === 'exited') {
      return Option.some(`it exited with ${outcome.value.reason}`);
    }
    child.disconnect();
    child.unref();
    return Option.none();
  });

/**
 * Starts the server in the background with `args`, and returns its pid once Caddy, frps and the
 * auth service all listen. The caller has checked that none runs already.
 */
const startDetached = (state: StateDir, args: readonly string[]) =>
  Effect.gen(function* spawnAndAwaitReady() {
    const from = yield* Effect.promise(() => mkdir(state.dir, { recursive: true })).pipe(
      Effect.andThen(logSize(state.log)),
    );
    const child = yield* spawnServer(state, args);
    const { pid } = child;
    if (pid === undefined) {
      return yield* startFailed(state, from, 'it could not be spawned');
    }
    yield* Effect.promise(() => writeFile(state.pid, `${pid}\n`));
    const failure = yield* awaitReady(child, pid);
    if (Option.isSome(failure)) {
      return yield* startFailed(state, from, failure.value);
    }
    return pid;
  });

const stopServer = (state: StateDir) =>
  Effect.gen(function* terminateAndForget() {
    const current = yield* serverStatus(state);
    if (current._tag === 'running') {
      yield* terminate(current.pid);
    }
    yield* Effect.promise(() => rm(state.pid, { force: true }));
    return current;
  });

export { readyMessage, refuseIfRunning, serverStatus, startDetached, stateDirOf, stopServer };
export type { StateDir };
