import { rm, stat, writeFile } from 'node:fs/promises';

import { Effect } from 'effect';

import { WtTunnelError } from './errors.ts';
import { readTextIfExists } from './files.ts';
import { frpcBinary } from './frpc-binary.ts';
import { renderFrpcConfig, serverToken, tokenEnvironment } from './frpc-config.ts';
import { processLogFile, processStatus, startProcess, stopProcess } from './processes.ts';
import { routedApps } from './provision-ports.ts';
import type { RoutedApp } from './provision-ports.ts';
import type { Resource } from './resource.ts';

/**
 * The token first, so a missing one fails before the download. `up` runs this before it creates
 * anything, so a missing prerequisite changes nothing.
 */
const frpcLaunch = Effect.gen(function* tokenThenBinary() {
  const token = yield* serverToken;
  const binary = yield* frpcBinary;
  return { binary, token };
});

const confirmPolls = 75;
const confirmPollInterval = '200 millis';

type ProxyOutcome =
  | { readonly _tag: 'pending' }
  | { readonly _tag: 'rejected'; readonly reason: string }
  | { readonly _tag: 'started' };

/** Frpc logs one line per proxy once the server has answered its registration. */
const proxyOutcome = (lines: readonly string[], app: string): ProxyOutcome => {
  if (lines.some((line) => line.includes(`[${app}] start proxy success`))) {
    return { _tag: 'started' };
  }
  const marker = `[${app}] start error: `;
  const line = lines.find((candidate) => candidate.includes(marker));
  return line === undefined
    ? { _tag: 'pending' }
    : { _tag: 'rejected', reason: line.slice(line.indexOf(marker) + marker.length) };
};

const logSize = (file: string) =>
  Effect.promise(async () => {
    try {
      const info = await stat(file);
      return info.size;
    } catch {
      return 0;
    }
  });

/** The log lines written since `offset`: what this frpc instance has said so far. */
const linesSince = (file: string, offset: number) =>
  Effect.promise(() => readTextIfExists(file)).pipe(
    Effect.map((text) =>
      Buffer.from(text ?? '')
        .subarray(offset)
        .toString('utf8')
        .split('\n'),
    ),
  );

/** Frps's reason when another frpc already serves the host. */
const hostTaken = 'router config conflict';

const rejectedMessage = (rejected: readonly (readonly [RoutedApp, string])[]) =>
  [
    'The tunnel server refused these hosts:',
    ...rejected.map(
      ([{ hostname }, reason]) =>
        `  ${hostname}: ${reason === hostTaken ? 'another worktree already serves it' : reason}`,
    ),
  ].join('\n');

/** One look at the log: true once every proxy started, a failure once any was refused. */
const proxiesStarted = (stateDir: string, apps: readonly RoutedApp[], offset: number) =>
  Effect.gen(function* readOutcomes() {
    const lines = yield* linesSince(processLogFile(stateDir, 'frpc'), offset);
    const outcomes = apps.map((app) => [app, proxyOutcome(lines, app.app)] as const);
    const rejected = outcomes.flatMap(([app, outcome]) =>
      outcome._tag === 'rejected' ? [[app, outcome.reason] as const] : [],
    );
    if (rejected.length > 0) {
      yield* stopProcess(stateDir, 'frpc');
      return yield* new WtTunnelError({ message: rejectedMessage(rejected) });
    }
    return outcomes.every(([, outcome]) => outcome._tag === 'started');
  });

/**
 * Starting frpc only proves it logged in; the server can still refuse a proxy, for example when
 * another worktree already serves that host. Waits until every proxy has an answer.
 */
const confirmProxies = (stateDir: string, apps: readonly RoutedApp[], offset: number) =>
  Effect.gen(function* pollLog() {
    const log = processLogFile(stateDir, 'frpc');
    for (let poll = 0; poll < confirmPolls; poll++) {
      if (yield* proxiesStarted(stateDir, apps, offset)) {
        return yield* Effect.void;
      }
      if ((yield* processStatus(stateDir, 'frpc'))._tag !== 'running') {
        return yield* new WtTunnelError({
          message: `frpc stopped before the server accepted its hosts. See ${log}`,
        });
      }
      yield* Effect.sleep(confirmPollInterval);
    }
    return yield* new WtTunnelError({
      message: `The tunnel server did not confirm every host in time. See ${log}`,
    });
  });

/** A running frpc read its config at start, so a changed config means a restart. */
const writeConfig = (stateDir: string, file: string, wanted: string) =>
  Effect.gen(function* replaceIfChanged() {
    if ((yield* Effect.promise(() => readTextIfExists(file))) !== wanted) {
      yield* stopProcess(stateDir, 'frpc');
      yield* Effect.promise(() => writeFile(file, wanted));
    }
  });

/** One frpc per worktree, with one HTTP proxy per routed app. */
const frpc: Resource = {
  ensure: (context, state) =>
    Effect.gen(function* writeConfigThenStart() {
      const { binary, token } = yield* frpcLaunch;
      const { stateDir, frpcConfigFile } = context.worktree;
      const apps = routedApps(context, state.ports);
      yield* writeConfig(
        stateDir,
        frpcConfigFile,
        renderFrpcConfig(context.config.server, context.worktree, apps),
      );
      if ((yield* processStatus(stateDir, 'frpc'))._tag !== 'running') {
        const offset = yield* logSize(processLogFile(stateDir, 'frpc'));
        const spec = { args: ['-c', frpcConfigFile], command: binary, name: 'frpc' } as const;
        yield* startProcess(stateDir, { ...spec, env: tokenEnvironment(token) });
        yield* confirmProxies(stateDir, apps, offset);
      }
      return state;
    }),
  name: 'frpc',
  remove: ({ worktree }, state) =>
    stopProcess(worktree.stateDir, 'frpc').pipe(
      Effect.andThen(Effect.promise(() => rm(worktree.frpcConfigFile, { force: true }))),
      Effect.as(state),
    ),
};

export { frpc, frpcLaunch };
