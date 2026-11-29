import { readFile } from 'node:fs/promises';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { emptyState, freshReservations, provisionContext, withNode } from '../test/fixtures.ts';
import { ports, routedApps } from './provision-ports.ts';
import { ensureAll, removeAll } from './provision.ts';
import type { ProvisionContext } from './resource.ts';
import type { WorktreeState } from './state.ts';

const apps = {
  api: { portEnv: 'API_PORT' },
  app: { portEnv: 'APP_PORT' },
  db: { portEnv: 'DB_PORT', route: false },
};

const portsOf = (state: WorktreeState): Readonly<Record<string, number>> => state.ports;

/** Host name → port, for every app frpc serves. */
const routesOf = (context: ProvisionContext, state: WorktreeState) =>
  Object.fromEntries(
    routedApps(context, state.ports).map(({ hostname, port }) => [hostname, port]),
  );

describe('reserving ports for a worktree', () => {
  it.effect(
    'routes only apps with a route and writes every port plus the host to the env file',
    () =>
      Effect.gen(function* reserveThree() {
        yield* freshReservations;
        const context = yield* provisionContext('feat-x', apps);
        const state = yield* ensureAll(context, emptyState(context), [ports]);
        const { api, app, db } = portsOf(state);

        expect(Object.keys(state.ports)).toStrictEqual(['api', 'app', 'db']);
        expect(routesOf(context, state)).toStrictEqual({
          'api.feat-x.dev.example.test': api,
          'app.feat-x.dev.example.test': app,
        });
        expect(yield* Effect.promise(() => readFile(context.worktree.envFile, 'utf8'))).toBe(
          [
            `API_PORT=${api}`,
            `APP_PORT=${app}`,
            `DB_PORT=${db}`,
            'WT_TUNNEL_HOST=feat-x.dev.example.test',
            '',
          ].join('\n'),
        );
      }).pipe(withNode),
  );

  it.effect('never hands a stopped worktree’s port to another worktree', () =>
    Effect.gen(function* keepStoppedPorts() {
      yield* freshReservations;
      const featX = yield* provisionContext('feat-x', apps);
      const featY = yield* provisionContext('feat-y', apps);
      const stateX = yield* ensureAll(featX, emptyState(featX), [ports]);
      // The feat-y worktree starts from a state claiming feat-x's ports, as a copied state file would.
      const stateY = yield* ensureAll(featY, { ...emptyState(featY), ports: stateX.ports }, [
        ports,
      ]);
      const xAgain = yield* ensureAll(featX, stateX, [ports]);

      expect(xAgain.ports).toStrictEqual(stateX.ports);
      for (const port of Object.values(stateY.ports)) {
        expect(Object.values(stateX.ports)).not.toContain(port);
      }
    }).pipe(withNode),
  );
});

describe('pinned ports', () => {
  it.effect('refuses a pinned port that another worktree holds', () =>
    Effect.gen(function* refusePinned() {
      yield* freshReservations;
      const pinned = { api: { port: 28_787, portEnv: 'API_PORT' } };
      const featX = yield* provisionContext('feat-x', pinned);
      const featY = yield* provisionContext('feat-y', pinned);
      yield* ensureAll(featX, emptyState(featX), [ports]);
      const error = yield* Effect.flip(ensureAll(featY, emptyState(featY), [ports]));
      expect(error.message).toBe(
        `Port 28787 for api is reserved by the worktree at ${featX.worktree.dir}`,
      );
    }).pipe(withNode),
  );

  it.effect('frees the ports on remove, so the next worktree can take them', () =>
    Effect.gen(function* freeOnRemove() {
      yield* freshReservations;
      const pinned = { api: { port: 28_788, portEnv: 'API_PORT' } };
      const featX = yield* provisionContext('feat-x', pinned);
      const featY = yield* provisionContext('feat-y', pinned);
      const stateX = yield* ensureAll(featX, emptyState(featX), [ports]);
      yield* removeAll(featX, stateX, [ports]);
      const stateY = yield* ensureAll(featY, emptyState(featY), [ports]);
      expect(portsOf(stateY).api).toBe(28_788);
    }).pipe(withNode),
  );
});

describe('root apps', () => {
  it.effect('serves the app labelled root at the bare worktree host, not at root.<worktree>', () =>
    Effect.gen(function* reserveRoot() {
      yield* freshReservations;
      const context = yield* provisionContext('feat-x', {
        api: { portEnv: 'API_PORT' },
        root: { portEnv: 'WEB_PORT' },
      });
      const state = yield* ensureAll(context, emptyState(context), [ports]);
      const { api, root } = portsOf(state);

      expect(routesOf(context, state)).toStrictEqual({
        'api.feat-x.dev.example.test': api,
        'feat-x.dev.example.test': root,
      });
    }).pipe(withNode),
  );
});
