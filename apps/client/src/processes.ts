import { spawn } from 'node:child_process';
import { open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Effect } from 'effect';

import { errorCode } from './errno.ts';
import { WtTunnelError } from './errors.ts';
import { execFileText } from './exec.ts';
import { readTextIfExists } from './files.ts';

/** Signal 0 checks that a process exists without touching it. */
const probeSignal = 0;
const firstPid = 1;
const logTailLines = 15;
/** How long a fresh process must survive before it counts as started. */
const startupGrace = '1500 millis';
const stopPollInterval = '100 millis';
const stopPolls = 50;

interface ProcessSpec {
  readonly args: readonly string[];
  readonly command: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly name: 'frpc';
}

type ProcessName = ProcessSpec['name'];

type ProcessStatus =
  | { readonly _tag: 'running'; readonly pid: number }
  | { readonly _tag: 'stopped' }
  | { readonly _tag: 'stale'; readonly pid: number };

const pidFile = (stateDir: string, name: ProcessName) => join(stateDir, `${name}.pid`);
const processLogFile = (stateDir: string, name: ProcessName) => join(stateDir, `${name}.log`);

const alive = (pid: number) => {
  try {
    process.kill(pid, probeSignal);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
};

/**
 * A pid file can outlive its process and the pid can be reused, so a pid only counts as ours while
 * its argv still mentions this worktree's state dir.
 */
const ownedBy = (pid: number, stateDir: string) =>
  execFileText('ps', ['-o', 'args=', '-p', String(pid)]).pipe(
    Effect.map((args) => args.includes(stateDir)),
    Effect.orElseSucceed(() => false),
  );

const processStatus = (stateDir: string, name: ProcessName): Effect.Effect<ProcessStatus> =>
  Effect.gen(function* readPidFile() {
    const text = yield* Effect.promise(() => readTextIfExists(pidFile(stateDir, name)));
    if (text === undefined) {
      return { _tag: 'stopped' };
    }
    const pid = Number(text.trim());
    if (Number.isInteger(pid) && pid >= firstPid && alive(pid) && (yield* ownedBy(pid, stateDir))) {
      return { _tag: 'running', pid };
    }
    return { _tag: 'stale', pid };
  });

const tail = (file: string) =>
  Effect.promise(() => readTextIfExists(file)).pipe(
    Effect.map((text) => (text ?? '').trimEnd().split('\n').slice(-logTailLines).join('\n')),
  );

const failedToStart = (name: ProcessName) => (cause: unknown) =>
  new WtTunnelError({ message: `Failed to start ${name}: ${String(cause)}` });

/** Spawn failures throw synchronously, as Node reports a missing command. */
const spawnDetached = (spec: ProcessSpec, logFd: number) => {
  const child = spawn(spec.command, [...spec.args], {
    detached: true,
    env: { ...process.env, ...spec.env },
    stdio: ['ignore', logFd, logFd],
  });
  child.unref();
  if (child.pid === undefined) {
    throw new Error(`could not spawn ${spec.command}`);
  }
  return child.pid;
};

/**
 * Starts the process with its output appended to `log`. The child holds its own copy of the log
 * descriptor, so ours is closed without waiting.
 */
const spawnLogging = (spec: ProcessSpec, log: string) =>
  Effect.gen(function* openLogThenSpawn() {
    const handle = yield* Effect.tryPromise({
      catch: failedToStart(spec.name),
      try: () => open(log, 'a'),
    });
    return yield* Effect.try({
      catch: failedToStart(spec.name),
      try: () => spawnDetached(spec, handle.fd),
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          void handle.close();
        }),
      ),
    );
  });

/** Fails with the log's last lines when the process dies within the startup grace period. */
const survivesStartup = (stateDir: string, name: ProcessName, pid: number) =>
  Effect.gen(function* waitThenCheck() {
    yield* Effect.sleep(startupGrace);
    if (!alive(pid)) {
      yield* Effect.promise(() => rm(pidFile(stateDir, name), { force: true }));
      const log = processLogFile(stateDir, name);
      yield* new WtTunnelError({
        message: `${name} exited right after starting. Last log lines (${log}):\n${yield* tail(log)}`,
      });
    }
  });

const startProcess = (stateDir: string, spec: ProcessSpec) =>
  Effect.gen(function* spawnUnlessRunning() {
    const current = yield* processStatus(stateDir, spec.name);
    if (current._tag === 'running') {
      return current.pid;
    }
    const log = processLogFile(stateDir, spec.name);
    const pid = yield* spawnLogging(spec, log);
    yield* Effect.promise(() => writeFile(pidFile(stateDir, spec.name), `${pid}\n`));
    yield* survivesStartup(stateDir, spec.name, pid);
    return pid;
  });

/** SIGTERM, then SIGKILL if the process is still alive after the polls. */
const terminate = (pid: number) =>
  Effect.gen(function* termThenKill() {
    process.kill(pid, 'SIGTERM');
    for (let poll = 0; poll < stopPolls && alive(pid); poll++) {
      yield* Effect.sleep(stopPollInterval);
    }
    if (alive(pid)) {
      process.kill(pid, 'SIGKILL');
    }
  });

const stopProcess = (stateDir: string, name: ProcessName) =>
  Effect.gen(function* terminateAndForget() {
    const current = yield* processStatus(stateDir, name);
    if (current._tag === 'running') {
      yield* terminate(current.pid);
    }
    yield* Effect.promise(() => rm(pidFile(stateDir, name), { force: true }));
    return current;
  });

export { processLogFile, processStatus, startProcess, stopProcess };
export type { ProcessName, ProcessSpec };
