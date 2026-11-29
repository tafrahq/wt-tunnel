import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { TestConsole } from 'effect/testing';

import { cli, cliHere, groupAlive, sandbox, terminatedOnceReady } from '../test/cli.ts';
import { testConfigJson } from '../test/fixtures.ts';

describe('wt-tunnel-server check', () => {
  it.live(
    'reads --config, a file or a directory, else WT_TUNNEL_SERVER_CONFIG, and fails without either',
    () =>
      Effect.gen(function* checkConfig() {
        const { config, dir, serverDir } = yield* sandbox;

        const [fromFile, fromDir, fromEnv, neither, invalid] = yield* Effect.all(
          [
            cli(['check', '--config', config]),
            cli(['check', '--config', serverDir]),
            // The environment's ca paths are relative to the current directory.
            cli(['check'], { WT_TUNNEL_SERVER_CONFIG: JSON.stringify(testConfigJson) }, serverDir),
            cli(['check'], { WT_TUNNEL_SERVER_CONFIG: '' }, dir),
            cli(['check'], { WT_TUNNEL_SERVER_CONFIG: '{}' }),
          ],
          { concurrency: 'unbounded' },
        );

        expect(fromFile).toStrictEqual({
          code: 0,
          stderr: '',
          stdout: `${config} is a valid server config\n`,
        });
        expect(fromDir.stdout).toBe(`${config} is a valid server config\n`);
        expect(fromEnv.code).toBe(0);
        expect(neither.code).toBe(1);
        expect(neither.stderr).toBe(
          'wt-tunnel-server: pass --config <file or directory>, set WT_TUNNEL_SERVER_CONFIG, or run in a directory that holds wt-tunnel-server.json\n',
        );
        expect(invalid.code).toBe(1);
        expect(invalid.stderr).toContain('WT_TUNNEL_SERVER_CONFIG is not a valid server config');
      }),
    30_000,
  );
});

describe('the default config file', () => {
  it.live(
    'reads ./wt-tunnel-server.json when neither --config nor WT_TUNNEL_SERVER_CONFIG is set',
    () =>
      Effect.gen(function* defaultFile() {
        const { dir, serverDir } = yield* sandbox;
        const invalid = join(dir, 'invalid');
        yield* Effect.promise(async () => {
          await mkdir(invalid);
          await writeFile(join(invalid, 'wt-tunnel-server.json'), '{}');
        });
        const valid = JSON.stringify({
          ...testConfigJson,
          ca: { cert: join(serverDir, 'ca.crt'), key: join(serverDir, 'ca.key') },
        });
        const [fromCwd, envWins, flagWins] = yield* Effect.all(
          [
            cli(['check'], { WT_TUNNEL_SERVER_CONFIG: '' }, serverDir),
            cli(['check'], { WT_TUNNEL_SERVER_CONFIG: valid }, invalid),
            cli(['check', '--config', join(serverDir, 'wt-tunnel-server.json')], {}, invalid),
          ],
          { concurrency: 'unbounded' },
        );
        expect(fromCwd).toStrictEqual({
          code: 0,
          stderr: '',
          stdout: 'wt-tunnel-server.json is a valid server config\n',
        });
        expect(envWins.stdout).toBe('WT_TUNNEL_SERVER_CONFIG is a valid server config\n');
        expect(flagWins.code).toBe(0);
      }),
    30_000,
  );
});

/** Starts a detached server, checks that `start` reports it, and yields its pid. */
const startDetached = (args: readonly string[], log: string) =>
  Effect.gen(function* startAndRead() {
    const started = yield* cli(args);
    expect(started.stderr).toBe('');
    expect(started.code).toBe(0);
    expect(started.stdout).toContain(`Log: ${log}.`);
    return Number(/pid (?<pid>\d+)/u.exec(started.stdout)?.groups?.pid);
  });

describe('a detached server', () => {
  it.live(
    'starts in the background, refuses a second start, and stops with Caddy and frps',
    () =>
      Effect.gen(function* lifecycle() {
        const { startArgs, stateDir } = yield* sandbox;
        const log = join(stateDir, 'server.log');

        const pid = yield* startDetached(startArgs('caddy'), log);

        const [running, second] = yield* Effect.all([
          cli(['status', '--state-dir', stateDir]),
          cli(startArgs('caddy')),
        ]);
        expect([running.code, running.stdout]).toMatchObject([
          0,
          expect.stringMatching(new RegExp(`^running: pid ${pid}, since .*, log ${log}\n$`, 'u')),
        ]);
        expect([second.code, second.stderr]).toStrictEqual([
          1,
          `wt-tunnel-server: already running (pid ${pid}, log ${log}). Run wt-tunnel-server stop first.\n`,
        ]);

        const stopped = yield* cli(['stop', '--state-dir', stateDir]);
        expect([stopped, groupAlive(pid)]).toStrictEqual([
          { code: 0, stderr: '', stdout: `Stopped (pid ${pid}).\n` },
          false,
        ]);
        const after = yield* cli(['status', '--state-dir', stateDir]);
        expect(after).toStrictEqual({ code: 3, stderr: '', stdout: 'stopped\n' });
      }),
    30_000,
  );
});

describe('stopping and failing to start', () => {
  it.live(
    'stop with nothing running says so and exits 0',
    () =>
      Effect.gen(function* stopNothing() {
        const { stateDir } = yield* sandbox;

        const stopped = yield* cli(['stop', '--state-dir', stateDir]);

        expect(stopped).toStrictEqual({ code: 0, stderr: '', stdout: 'Not running.\n' });
      }),
    30_000,
  );

  it.live(
    'fails start with the log and the setcap hint when Caddy may not bind its ports',
    () =>
      Effect.gen(function* deniedBind() {
        const { dir, startArgs, stateDir } = yield* sandbox;

        const started = yield* cli(startArgs('caddy-denied'));

        expect(started.code).toBe(1);
        expect(started.stderr).toContain('the server did not start');
        expect(started.stderr).toContain('[caddy] listen tcp :443: bind: permission denied');
        expect(started.stderr).toContain(
          `sudo setcap cap_net_bind_service=+ep ${join(dir, 'caddy-denied')}`,
        );
        const status = yield* cli(['status', '--state-dir', stateDir]);
        expect(status.code).toBe(3);
      }),
    30_000,
  );
});

describe('a foreground server', () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it.live(
    'exits 0 when SIGTERM stops it',
    () =>
      Effect.gen(function* stopOnSigterm() {
        const { startArgs } = yield* sandbox;

        const code = yield* terminatedOnceReady(
          startArgs('caddy').filter((arg) => arg !== '--detach'),
        );

        expect(code).toBe(0);
      }),
    30_000,
  );

  it.live(
    'prints why it stopped and the setcap hint, and exits 1, when Caddy may not bind its ports',
    () =>
      Effect.gen(function* foregroundDenied() {
        const { dir, startArgs } = yield* sandbox;

        yield* cliHere(startArgs('caddy-denied').filter((arg) => arg !== '--detach'));

        const errors = (yield* TestConsole.errorLines).join('\n');
        expect(errors).toMatch(/^caddy exited \(.+\); stopping\n/u);
        expect(errors).toContain(
          `sudo setcap cap_net_bind_service=+ep ${join(dir, 'caddy-denied')}`,
        );
        expect(yield* TestConsole.logLines).toContain('auth listening on 127.0.0.1:4000');
        expect(process.exitCode).toBe(1);
      }).pipe(Effect.provide(TestConsole.layer)),
    30_000,
  );
});
