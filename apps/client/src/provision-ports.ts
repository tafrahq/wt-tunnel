import { writeFile } from 'node:fs/promises';

import type { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Console, Effect, Record } from 'effect';

import { hostnameFor, worktreeZone } from './domain.ts';
import type { AppLabel, Port } from './domain.ts';
import { WtTunnelError } from './errors.ts';
import { allocate, claim, release, reservationsDir } from './ports.ts';
import type { ProvisionContext, Resource } from './resource.ts';
import type { WorktreeState } from './state.ts';

type PortsByApp = Record.ReadonlyRecord<AppLabel, Port>;

interface PortRequest {
  readonly app: AppLabel;
  readonly dir: string;
  readonly owner: string;
  /** Ports already given to other apps of this worktree. */
  readonly used: readonly number[];
}

const claimPinned = (request: PortRequest, pinned: Port) =>
  Effect.gen(function* failIfTaken() {
    const result = yield* claim(request.dir, pinned, request.owner);
    if (result._tag === 'taken') {
      return yield* new WtTunnelError({
        message: `Port ${pinned} for ${request.app} is reserved by the worktree at ${result.owner}`,
      });
    }
    return pinned;
  });

/** The saved port while this worktree still holds it, else a newly allocated one. */
const keepOrAllocate = (request: PortRequest, saved: Port | undefined) =>
  Effect.gen(function* reuseSavedPort() {
    if (saved !== undefined && !request.used.includes(saved)) {
      const result = yield* claim(request.dir, saved, request.owner);
      if (result._tag !== 'taken') {
        return saved;
      }
      yield* Console.log(
        `  port ${saved} for ${request.app} now belongs to ${result.owner}; picking a new one`,
      );
    }
    return yield* allocate(request.dir, request.owner, request.used);
  });

const reservePorts = (context: ProvisionContext, state: WorktreeState, dir: string) =>
  Effect.gen(function* reserveEachApp() {
    const assigned = new Map<AppLabel, Port>();
    for (const [app, { port: pinned }] of Record.toEntries(context.config.apps)) {
      const request = { app, dir, owner: context.worktree.dir, used: [...assigned.values()] };
      const port =
        pinned === undefined
          ? yield* keepOrAllocate(request, state.ports[app])
          : yield* claimPinned(request, pinned);
      assigned.set(app, port);
    }
    return Object.fromEntries(assigned);
  });

const envFileContents = (context: ProvisionContext, ports: PortsByApp) => {
  const lines = Record.collect(
    context.config.apps,
    (app, { portEnv }) => `${portEnv}=${ports[app]}`,
  );
  const host = worktreeZone(context.worktree.name, context.config.domain);
  return `${[...lines, `WT_TUNNEL_HOST=${host}`].join('\n')}\n`;
};

/** The app labelled `root` is served at the bare `<worktree>.<domain>`; others get a label in front. */
const rootAppLabel = 'root';

const appHostname = (context: ProvisionContext, app: AppLabel): Hostname =>
  app === rootAppLabel
    ? worktreeZone(context.worktree.name, context.config.domain)
    : hostnameFor(app, context.worktree.name, context.config.domain);

interface RoutedApp {
  readonly app: AppLabel;
  readonly hostname: Hostname;
  readonly port: Port;
}

/** The apps with a route and a reserved port, each with the host name it is served at. */
const routedApps = (context: ProvisionContext, ports: PortsByApp): readonly RoutedApp[] =>
  Record.collect(context.config.apps, (app, { route }): readonly RoutedApp[] => {
    const port = ports[app];
    return route === false || port === undefined
      ? []
      : [{ app, hostname: appHostname(context, app), port }];
  }).flat();

/**
 * Ports are reserved per user in files (see ports.ts), so a stopped worktree keeps its ports and no
 * other worktree can be handed them.
 */
const ports: Resource = {
  ensure: (context, state) =>
    Effect.gen(function* reserveAndWriteEnv() {
      const dir = reservationsDir();
      const assigned = yield* reservePorts(context, state, dir);
      yield* release(dir, context.worktree.dir, Object.values(assigned));
      yield* Effect.promise(() =>
        writeFile(context.worktree.envFile, envFileContents(context, assigned)),
      );
      return { ...state, ports: assigned };
    }),
  name: 'ports',
  remove: (context, state) =>
    release(reservationsDir(), context.worktree.dir).pipe(Effect.as({ ...state, ports: {} })),
};

export { ports, routedApps };
export type { RoutedApp };
