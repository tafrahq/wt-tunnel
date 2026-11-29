import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Console, Effect } from 'effect';

import type { Binaries } from './binaries.ts';
import { firstExit, startChildren } from './children.ts';
import type { Exited } from './children.ts';
import { serveAuth } from './listen.ts';
import { announceWhenReady } from './ready.ts';
import type { Ports } from './render.ts';
import { childSpecs, writeRuntimeFiles } from './runtime.ts';

const firstUnprivilegedPort = 1024;

/** Caddy reports `listen tcp :443: bind: permission denied` when it may not bind a low port. */
const bindDeniedHint = (exited: Exited, binaries: Binaries, ports: Ports) =>
  exited.name === 'caddy' && exited.output.some((line) => line.includes('bind: permission denied'))
    ? [
        `caddy may not bind ports below ${firstUnprivilegedPort} (https ${ports.https}, http ${ports.http}) as this user. Do one of:`,
        `  - let this caddy bind them: sudo setcap cap_net_bind_service=+ep ${binaries.caddy}`,
        '  - run wt-tunnel-server as root',
        `  - pick ports of ${firstUnprivilegedPort} or above with --https-port and --http-port`,
      ].join('\n')
    : undefined;

interface SuperviseOptions {
  readonly binaries: Binaries;
  readonly ports: Ports;
}

/**
 * Runs the auth service, Caddy and frps until a child dies or the runtime turns SIGTERM or SIGINT
 * into an interruption; either way the children get SIGTERM. A dead child fails the process so the
 * platform restarts the whole Machine.
 */
const supervise = (config: ServerConfig, { binaries, ports }: SuperviseOptions) =>
  Effect.gen(function* superviseChildren() {
    const dir = yield* writeRuntimeFiles(config, ports);
    yield* serveAuth(config);
    const children = yield* startChildren(childSpecs(dir, binaries));
    yield* Effect.forkScoped(announceWhenReady(ports));
    const exited = yield* firstExit(children);
    yield* Console.error(`${exited.name} exited (${exited.reason}); stopping`);
    const hint = bindDeniedHint(exited, binaries, ports);
    if (hint !== undefined) {
      yield* Console.error(hint);
    }
    process.exitCode = 1;
  }).pipe(Effect.scoped);

export { supervise };
export type { SuperviseOptions };
