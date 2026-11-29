import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

import { Effect } from 'effect';

const stopGraceMillis = 10_000;
/** How many of a child's last output lines to keep for explaining why it exited. */
const keptLines = 20;

interface ChildSpec {
  readonly args: readonly string[];
  readonly command: string;
  readonly env: Readonly<Record<string, string>>;
  readonly name: string;
}

interface Child {
  readonly name: string;
  /** The child's last output lines, oldest first. */
  readonly output: readonly string[];
  readonly process: ChildProcess;
}

interface Exited {
  readonly name: string;
  readonly output: readonly string[];
  readonly reason: string;
}

const eachLine = (stream: Readable | null, onLine: (line: string) => void) => {
  if (stream !== null) {
    createInterface({ input: stream }).on('line', onLine);
  }
};

const startChild = (spec: ChildSpec): Child => {
  const output: string[] = [];
  const child = spawn(spec.command, [...spec.args], {
    env: { ...process.env, ...spec.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const onLine = (line: string) => {
    console.log(`[${spec.name}] ${line}`);
    output.push(line);
    output.splice(0, output.length - keptLines);
  };
  eachLine(child.stdout, onLine);
  eachLine(child.stderr, onLine);
  return { name: spec.name, output, process: child };
};

const running = (child: Child) =>
  child.process.exitCode === null && child.process.signalCode === null;

/** SIGTERM to every child still running, then SIGKILL to any left after the grace period. */
const stopChildren = (children: readonly Child[]) =>
  Effect.promise(async () => {
    const alive = children.filter((child) => running(child));
    const exits = alive.map((child) => once(child.process, 'exit'));
    for (const child of alive) {
      child.process.kill('SIGTERM');
    }
    const timer = setTimeout(() => {
      for (const child of alive.filter((candidate) => running(candidate))) {
        child.process.kill('SIGKILL');
      }
    }, stopGraceMillis);
    await Promise.all(exits);
    clearTimeout(timer);
  });

/** Starts the children for the scope; closing the scope stops them. */
const startChildren = (specs: readonly ChildSpec[]) =>
  Effect.acquireRelease(
    Effect.sync(() => specs.map((spec) => startChild(spec))),
    (children: readonly Child[]) => stopChildren(children),
  );

const childExit = ({ name, output, process: child }: Child) =>
  Effect.callback<Exited>((resume) => {
    child.once('error', (error: Readonly<Error>) => {
      resume(Effect.succeed({ name, output, reason: error.message }));
    });
    // 'close' waits for the output streams to end, so `output` holds the last lines.
    child.once('close', (code, signal) => {
      resume(Effect.succeed({ name, output, reason: `code ${code} signal ${signal}` }));
    });
  });

/** Completes with the first child to exit or fail to spawn. */
const firstExit = (children: readonly Child[]) =>
  Effect.raceAll(children.map((child) => childExit(child)));

export { firstExit, startChildren };
export type { Exited };
