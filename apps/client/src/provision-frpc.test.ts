import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import {
  emptyState,
  fakeFrpc,
  freshReservations,
  frpcToken,
  provisionContext,
  withNode,
} from '../test/fixtures.ts';
import { processStatus } from './processes.ts';
import { frpcLaunch } from './provision-frpc.ts';
import { ensureAll, removeAll } from './provision.ts';

const apps = { api: { portEnv: 'API_PORT' }, root: { portEnv: 'WEB_PORT' } };

/** Every file in the state dir, concatenated. */
const stateDirText = (dir: string) =>
  Effect.promise(async () => {
    const names = await readdir(dir);
    const texts = await Promise.all(names.map((name) => readFile(join(dir, name), 'utf8')));
    return texts.join('\n');
  });

/** Provisions a worktree served by a fake frpc twice, as `worktree add` then `up` do. */
const addThenUp = Effect.gen(function* provisionWithFakeFrpc() {
  const reservations = yield* freshReservations;
  const context = yield* provisionContext('feat-x', apps);
  process.env.WT_TUNNEL_FRPC = yield* fakeFrpc(context.worktree.dir);
  process.env.WT_TUNNEL_SERVER_TOKEN = frpcToken;
  const state = yield* ensureAll(context, emptyState(context));
  const first = yield* processStatus(context.worktree.stateDir, 'frpc');
  yield* ensureAll(context, state);
  const second = yield* processStatus(context.worktree.stateDir, 'frpc');
  return { context, first, reservations, second, state };
});

/** What a removed worktree could leave behind: its frpc, its config, its port reservations. */
const leftAfterRemove = (stateDir: string, reservations: string) =>
  Effect.all({
    frpc: processStatus(stateDir, 'frpc'),
    frpcConfig: Effect.promise(() => readdir(stateDir)).pipe(
      Effect.map((names: readonly string[]) => names.includes('frpc.toml')),
    ),
    reservedPorts: Effect.promise(() => readdir(join(reservations, 'ports'))),
  });

describe('a worktree served by frpc', () => {
  it.live(
    'starts frpc with the token in its environment only, leaves it alone on rerun, stops it and frees the ports on remove',
    () =>
      Effect.gen(function* addUpRemove() {
        const { context, first, reservations, second, state } = yield* addThenUp;
        const { stateDir } = context.worktree;

        expect(first._tag).toBe('running');
        expect(second).toStrictEqual(first);
        const text = yield* stateDirText(stateDir);
        expect(text).toContain('customDomains = ["feat-x.dev.example.test"]');
        expect(text).not.toContain(frpcToken);

        yield* removeAll(context, state);
        expect(yield* leftAfterRemove(stateDir, reservations)).toStrictEqual({
          frpc: { _tag: 'stopped' },
          frpcConfig: false,
          reservedPorts: [],
        });
      }).pipe(withNode),
    10_000,
  );
});

describe('what frpc needs from the server', () => {
  it.live(
    'fails naming each host the server refused, and stops frpc',
    () =>
      Effect.gen(function* refusedProxy() {
        yield* freshReservations;
        const context = yield* provisionContext('feat-x', apps);
        process.env.WT_TUNNEL_FRPC = yield* fakeFrpc(context.worktree.dir, 'api');
        process.env.WT_TUNNEL_SERVER_TOKEN = frpcToken;
        const error = yield* Effect.flip(ensureAll(context, emptyState(context)));
        expect(error.message).toBe(
          'The tunnel server refused these hosts:\n  api.feat-x.dev.example.test: another worktree already serves it',
        );
        expect(yield* processStatus(context.worktree.stateDir, 'frpc')).toStrictEqual({
          _tag: 'stopped',
        });
      }).pipe(withNode),
    10_000,
  );

  it.effect('fails naming WT_TUNNEL_SERVER_TOKEN when it is not set', () =>
    Effect.gen(function* withoutToken() {
      delete process.env.WT_TUNNEL_SERVER_TOKEN;
      const error = yield* Effect.flip(frpcLaunch);
      expect(error.message).toContain('Set WT_TUNNEL_SERVER_TOKEN');
    }),
  );
});
