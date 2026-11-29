import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Exit, Stdio } from 'effect';
import { TestConsole } from 'effect/testing';

import { creationEnv, deployDir } from '../test/fixtures.ts';
import { checkApproval, run } from './cli.ts';

/** Runs `wt-tunnel` in this process, its output in the TestConsole. */
const cli = (...args: readonly string[]) => {
  const stdio = Stdio.layerTest({ args: Effect.succeed(args) });
  return run('0.0.0').pipe(Effect.provide(stdio), Effect.provide(NodeServices.layer));
};

/** Sets `env` in process.env, which the CLI reads, until the scope closes. */
const withProcessEnv = (env: Readonly<Record<string, string>>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      Object.assign(process.env, env);
    }),
    () =>
      Effect.sync(() => {
        for (const name of Object.keys(env)) {
          delete process.env[name];
        }
      }),
  );

const approves = (operation: 'deploy' | 'destroy' | 'plan', yes: boolean, interactive: boolean) =>
  Effect.exit(checkApproval(operation, yes, interactive)).pipe(Effect.map(Exit.isSuccess));

describe('approving a deploy or destroy', () => {
  it.effect('fails without a terminal unless --yes is passed', () =>
    Effect.gen(function* approval() {
      for (const operation of ['deploy', 'destroy'] as const) {
        const error = yield* Effect.flip(checkApproval(operation, false, false));
        expect(error.message).toBe(
          `${operation} asks for approval, but stdin is not a terminal: pass --yes to apply without a prompt`,
        );
        expect(yield* approves(operation, true, false)).toBe(true);
        expect(yield* approves(operation, false, true)).toBe(true);
      }
      expect(yield* approves('plan', false, false)).toBe(true);
    }),
  );
});

describe('wt-tunnel in a deployment directory', () => {
  it.effect('creates the root, then the server folder around it, and says each is done', () =>
    Effect.gen(function* caThenPrepare() {
      const dir = yield* deployDir;
      const config = join(dir, 'wt-tunnel.deploy.json');
      const server = join(dir, '.server');
      yield* withProcessEnv(creationEnv);

      yield* cli('ca', 'create', '--config', config);
      yield* cli('prepare', '--config', config);

      const logs = yield* TestConsole.logLines;
      expect(logs[0]).toBe(
        `Wrote ${join(server, 'ca.crt')} and ${join(server, 'ca.key')} (readable by you only): wt-tunnel root (tunnel.example.test), name-constrained to dev.example.test. wt-tunnel deploy uploads them with the server config. Keep the key secret, and back it up with the rest of the folder.`,
      );
      expect(logs.at(-1)).toBe(`${server} is a valid server folder.`);
    }).pipe(Effect.scoped),
  );
});
