import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Stdio } from 'effect';
import { TestConsole } from 'effect/testing';

import { fakeFrpc, freshReservations, frpcToken, tmpDir } from '../test/fixtures.ts';
import { run } from './cli.ts';

/** Runs `wt-tunnel-client` in this process and yields what it printed to stdout. */
const cli = (...args: readonly string[]) =>
  Effect.gen(function* runAndRead() {
    const before = (yield* TestConsole.logLines).length;
    const stdio = Stdio.layerTest({ args: Effect.succeed(args) });
    yield* run('0.0.0').pipe(Effect.provide(stdio), Effect.provide(NodeServices.layer));
    return (yield* TestConsole.logLines).slice(before).join('\n');
  });

/** A worktree root holding wt-tunnel.json, as the current directory until the scope closes. */
const worktreeRoot = Effect.gen(function* rootAsCwd() {
  const root = yield* tmpDir('wt-tunnel-cli-');
  yield* Effect.promise(() =>
    writeFile(
      join(root, 'wt-tunnel.json'),
      JSON.stringify({
        apps: { api: { portEnv: 'API_PORT' }, root: { portEnv: 'WEB_PORT' } },
        domain: 'dev.example.test',
        server: { host: 'wt-tunnel.example.test' },
      }),
    ),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.cwd();
      process.chdir(root);
      return previous;
    }),
    (previous) =>
      Effect.sync(() => {
        process.chdir(previous);
      }),
  );
  return root;
});

/** Runs `worktree add myproject feat-x` in a fresh worktree root, served by a fake frpc. */
const addedWorktree = Effect.gen(function* addWithFakeFrpc() {
  yield* freshReservations;
  const root = yield* worktreeRoot;
  process.env.WT_TUNNEL_FRPC = yield* fakeFrpc(root);
  process.env.WT_TUNNEL_SERVER_TOKEN = frpcToken;
  const added = yield* cli('worktree', 'add', 'myproject', 'feat-x');
  return { added, root, stateDir: join(root, '.wt-tunnel') };
});

describe('wt-tunnel-client in a worktree root', () => {
  it.live(
    'adds the worktree and reports its URLs, its ports and the running frpc',
    () =>
      Effect.gen(function* addThenReport() {
        const { added, stateDir } = yield* addedWorktree;
        const env = yield* cli('env');
        const { api, web } =
          /API_PORT=(?<api>\d+)\nexport WEB_PORT=(?<web>\d+)/u.exec(env)?.groups ?? {};

        expect(added).toContain(
          [
            'Worktree feat-x, frpc to wt-tunnel.example.test:7000',
            `  https://api.feat-x.dev.example.test  →  http://127.0.0.1:${api}`,
            `  https://feat-x.dev.example.test  →  http://127.0.0.1:${web}`,
            '',
            `Start your dev servers with these ports (also in ${join(stateDir, 'env')}):`,
            `  API_PORT=${api}`,
            `  WEB_PORT=${web}`,
            '  WT_TUNNEL_HOST=feat-x.dev.example.test',
          ].join('\n'),
        );
        expect(env).toBe(
          `export API_PORT=${api}\nexport WEB_PORT=${web}\nexport WT_TUNNEL_HOST=feat-x.dev.example.test`,
        );
        expect(yield* cli('status')).toMatch(
          new RegExp(
            `^myproject feat-x, frpc to wt-tunnel.example.test:7000\n  frpc running \\(pid \\d+\\)\n  https://api.feat-x.dev.example.test  →  :${api}\n  https://feat-x.dev.example.test  →  :${web}$`,
            'u',
          ),
        );
      }).pipe(Effect.provide(TestConsole.layer)),
    30_000,
  );
});

describe('stopping and removing a worktree', () => {
  it.live(
    'stops frpc on down, then removes the worktree, which is no longer provisioned',
    () =>
      Effect.gen(function* downThenRemove() {
        const { root, stateDir } = yield* addedWorktree;

        expect(yield* cli('down')).toBe('Stopped frpc. Run wt-tunnel-client up to start again.');
        expect(yield* cli('status')).toContain('\n  frpc stopped\n');
        expect(yield* cli('worktree', 'remove')).toContain(
          `Removed myproject feat-x: its ports, frpc and ${stateDir} are gone.`,
        );
        const after = yield* Effect.flip(cli('status'));
        expect(after.message).toBe(
          `${root} is not provisioned. Run \`wt-tunnel-client worktree add <project> <worktree>\` first.`,
        );
      }).pipe(Effect.provide(TestConsole.layer)),
    30_000,
  );
});
