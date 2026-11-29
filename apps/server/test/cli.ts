import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeServices } from '@effect/platform-node';
import { Effect, Stdio } from 'effect';

import { run } from '../src/cli.ts';
import { tmpDir, writeConfigDir } from './fixtures.ts';

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url));

interface Run {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

/** ExecFile fails with the exit code in `code` when the program exits non-zero. */
const exitCode = (failure: unknown) =>
  failure instanceof Error && 'code' in failure ? Number(failure.code) : 0;

/** Runs `wt-tunnel-server` from source, to completion. */
const cli = (args: readonly string[], env: Readonly<Record<string, string>> = {}, cwd?: string) =>
  Effect.callback<Run>((resume) => {
    execFile(
      process.execPath,
      [bin, ...args],
      { cwd, env: { ...process.env, ...env } },
      (failure: unknown, stdout, stderr) => {
        resume(Effect.succeed({ code: exitCode(failure), stderr, stdout }));
      },
    );
  });

/**
 * Starts `wt-tunnel-server` from source, sends it SIGTERM once it is ready, and yields its exit
 * code. A test that times out kills it instead.
 */
const terminatedOnceReady = (args: readonly string[]) =>
  Effect.callback<number | null>((resume) => {
    const server = spawn(process.execPath, [bin, ...args], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    server.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('ready: ')) {
        server.kill('SIGTERM');
      }
    });
    server.once('exit', (code) => {
      resume(Effect.succeed(code));
    });
    return Effect.sync(() => {
      server.kill('SIGKILL');
    });
  });

/** Runs `wt-tunnel-server` in this process, its output in the TestConsole. */
const cliHere = (args: readonly string[]) => {
  const stdio = Stdio.layerTest({ args: Effect.succeed(args) });
  return run('0.0.0').pipe(Effect.provide(stdio), Effect.provide(NodeServices.layer));
};

/**
 * Stand-ins for Caddy and frps: each listens on the ports its rendered config names and runs until
 * signalled. frps takes half a second to stop, so `stop` must wait for it. The denied Caddy fails
 * the way Caddy does without permission to bind a low port.
 */
const fakes = {
  caddy: `import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
const config = readFileSync(process.argv[process.argv.indexOf('--config') + 1], 'utf8');
for (const key of ['https_port', 'http_port']) {
  createServer().listen(Number(new RegExp(key + ' (\\\\d+)').exec(config)[1]));
}`,
  'caddy-denied': `console.error('listen tcp :443: bind: permission denied');
process.exit(1);`,
  frps: `import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
const config = readFileSync(process.argv[process.argv.indexOf('-c') + 1], 'utf8');
createServer().listen(Number(/bindPort = (\\d+)/.exec(config)[1]));
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 500));`,
};

const freePort = Effect.callback<number>((resume) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    server.close(() => {
      resume(Effect.succeed(port));
    });
  });
});

/** The process group of a detached server: it, Caddy and frps. */
const groupAlive = (pid: number) => {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * A config file, the fake binaries, a state dir and free ports. Closing the scope stops any server
 * a failed test left running.
 */
const sandbox = Effect.gen(function* makeSandbox() {
  const dir = yield* tmpDir('wt-tunnel-server-cli-');
  const serverDir = join(dir, 'server');
  const config = yield* Effect.promise(async () => {
    await mkdir(serverDir);
    return writeConfigDir(serverDir);
  });
  yield* Effect.promise(async () => {
    await Promise.all(
      Object.entries(fakes).map(async ([name, body]: readonly [string, string]) => {
        await writeFile(join(dir, name), `#!${process.execPath}\n${body}\n`);
        await chmod(join(dir, name), 0o755);
      }),
    );
  });
  const stateDir = join(dir, 'state');
  yield* Effect.addFinalizer(() => cli(['stop', '--state-dir', stateDir]));
  const [https, http, tunnel] = yield* Effect.all([freePort, freePort, freePort]);
  const startArgs = (caddy: string) => [
    'start',
    '--detach',
    '--config',
    config,
    '--state-dir',
    stateDir,
    '--caddy',
    join(dir, caddy),
    '--frps',
    join(dir, 'frps'),
    '--https-port',
    String(https),
    '--http-port',
    String(http),
    '--tunnel-port',
    String(tunnel),
  ];
  return { config, dir, serverDir, startArgs, stateDir };
});

export { cli, cliHere, groupAlive, sandbox, terminatedOnceReady };
