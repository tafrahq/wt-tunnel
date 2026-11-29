import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Effect } from 'effect';

import { InfraError } from './errors.ts';
import type { Env } from './secrets.ts';

/*
 * The alchemy launcher from this package's own dependency, so users never install Alchemy. Its
 * package exports no bin path, so it is found next to the resolved library entry.
 */
const alchemyBin = path.join(
  path.dirname(createRequire(import.meta.url).resolve('alchemy')),
  '..',
  'bin',
  'cli.js',
);

/** The stack tsdown builds next to this file in dist/. */
const stackFile = fileURLToPath(new URL('stack.js', import.meta.url));

interface AlchemyRun {
  readonly args: readonly string[];
  /** Capture stdout and return it, rather than printing it. Logs still reach stderr. */
  readonly capture?: boolean;
  readonly cwd: string;
  readonly env: Env;
}

/**
 * Runs alchemy in the user's terminal, so its plan view and approval prompt work as usual, and
 * yields its stdout when asked to capture it.
 */
const runAlchemy = ({ args, capture = false, cwd, env }: AlchemyRun) =>
  Effect.callback<string, InfraError>((resume) => {
    const child = spawn(process.execPath, [alchemyBin, ...args], {
      cwd,
      env,
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    });
    const chunks: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.on('error', (cause: Readonly<Error>) => {
      resume(Effect.fail(new InfraError({ message: `cannot start alchemy: ${cause.message}` })));
    });
    child.on('close', (code) => {
      if (code !== 0) {
        process.stderr.write(Buffer.concat(chunks));
      }
      const failure = new InfraError({
        message: `alchemy ${args[0] ?? ''} failed (exit code ${String(code)})`,
      });
      resume(
        code === 0 ? Effect.succeed(Buffer.concat(chunks).toString('utf8')) : Effect.fail(failure),
      );
    });
  });

export { runAlchemy, stackFile };
