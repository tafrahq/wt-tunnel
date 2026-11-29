import { resolve } from 'node:path';

import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Console, Effect, Option, Schema } from 'effect';
import { Command, Flag } from 'effect/cli';

import { resolveBinaries } from './binaries.ts';
import type { Binaries } from './binaries.ts';
import { configFileOf, loadServerConfig } from './config.ts';
import { refuseIfRunning, serverStatus, startDetached, stateDirOf, stopServer } from './daemon.ts';
import type { StateDir } from './daemon.ts';
import { defaultPorts } from './render.ts';
import type { Ports } from './render.ts';

/** `status` exits with 3 when no server runs, as LSB init scripts do. */
const stoppedExitCode = 3;
const maxPort = 65_535;

const configFlag = Flag.String('config').pipe(
  Flag.withDescription(
    'The server config file. Default: the JSON in WT_TUNNEL_SERVER_CONFIG, else ./wt-tunnel-server.json.',
  ),
  Flag.optional,
);

const stateDirFlag = Flag.String('state-dir').pipe(
  Flag.withDescription(
    'Where a detached server keeps server.pid and server.log. Default: WT_TUNNEL_SERVER_STATE_DIR, else $XDG_STATE_HOME/wt-tunnel-server, else ~/.local/state/wt-tunnel-server.',
  ),
  Flag.optional,
);

const Port = Schema.Int.check(Schema.isBetween({ maximum: maxPort, minimum: 1 }));

const portFlag = (name: string, fallback: number, description: string) =>
  Flag.Int(name).pipe(
    Flag.withSchema(Port),
    Flag.withDescription(`${description} (default ${fallback})`),
    Flag.withDefault(fallback),
  );

const binaryFlag = (name: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(
      `Run this ${name} executable. Default: ${name} on PATH, else the pinned release, downloaded to the user cache on first use.`,
    ),
    Flag.optional,
  );

const stateDirFrom = (flag: Option.Option<string>) =>
  stateDirOf(Option.getOrUndefined(flag), process.env);

/** What `start` needs once the flags are checked. */
interface Start {
  readonly binaries: Binaries;
  readonly config: ServerConfig;
  /** The config file as an absolute path, so a detached server finds it from any directory. */
  readonly configFile: string | undefined;
  readonly ports: Ports;
  readonly state: StateDir;
}

/**
 * The arguments a detached server is started with: the resolved binaries, so it never downloads,
 * and the state dir, which is how `status` and `stop` recognise it.
 */
const foregroundArgs = ({ binaries, configFile, ports, state }: Start) => [
  'start',
  ...(configFile === undefined ? [] : ['--config', configFile]),
  '--state-dir',
  state.dir,
  '--caddy',
  binaries.caddy,
  '--frps',
  binaries.frps,
  '--https-port',
  String(ports.https),
  '--http-port',
  String(ports.http),
  '--tunnel-port',
  String(ports.tunnel),
];

const runForeground = ({ binaries, config, ports }: Start) =>
  Effect.gen(function* loadThenSupervise() {
    // Loaded here, so stop, status and check skip loading Better Auth.
    const supervise = yield* Effect.promise(async () => {
      const module = await import('./supervise.ts');
      return module.supervise;
    });
    yield* supervise(config, { binaries, ports });
  });

/** `stop` finds the server only in the state dir it was started with, so the hint names a flag. */
const runDetached = (start: Start, stateDirGiven: Option.Option<string>) =>
  startDetached(start.state, foregroundArgs(start)).pipe(
    Effect.flatMap((pid) =>
      Console.log(
        `wt-tunnel-server is running (pid ${pid}). Log: ${start.state.log}. Stop it with wt-tunnel-server stop${Option.isSome(stateDirGiven) ? ` --state-dir ${start.state.dir}` : ''}.`,
      ),
    ),
  );

const start = Command.make(
  'start',
  {
    caddy: binaryFlag('caddy'),
    config: configFlag,
    detach: Flag.Boolean('detach').pipe(
      Flag.withDescription(
        'Run in the background: return once the server listens, with its output in server.log',
      ),
      Flag.withDefault(false),
    ),
    frps: binaryFlag('frps'),
    http: portFlag('http-port', defaultPorts.http, 'The port Caddy redirects to https on'),
    https: portFlag('https-port', defaultPorts.https, 'The port Caddy serves dev hosts on'),
    stateDir: stateDirFlag,
    tunnel: portFlag('tunnel-port', defaultPorts.tunnel, 'The port frps accepts frpc on'),
  },
  (input) =>
    Effect.gen(function* startServer() {
      const state = stateDirFrom(input.stateDir);
      yield* refuseIfRunning(state);
      const file = yield* configFileOf(Option.getOrUndefined(input.config), process.env);
      const configFile = file === undefined ? undefined : resolve(file);
      // The config is checked before anything is downloaded.
      const config = yield* loadServerConfig(configFile, process.env);
      const binaries = yield* resolveBinaries({
        caddy: Option.getOrUndefined(input.caddy),
        frps: Option.getOrUndefined(input.frps),
      });
      const checked: Start = {
        binaries,
        config,
        configFile,
        ports: { http: input.http, https: input.https, tunnel: input.tunnel },
        state,
      };
      yield* input.detach ? runDetached(checked, input.stateDir) : runForeground(checked);
    }),
).pipe(
  Command.withDescription(
    'Run Caddy, frps and the sign-in service; in the foreground unless --detach',
  ),
);

/** A command that acts on the detached server that --state-dir names. */
const stateDirCommand = <Failure, Requirements>(
  name: string,
  description: string,
  act: (state: StateDir) => Effect.Effect<void, Failure, Requirements>,
) =>
  Command.make(name, { stateDir: stateDirFlag }, ({ stateDir }) =>
    act(stateDirFrom(stateDir)),
  ).pipe(Command.withDescription(description));

const stop = stateDirCommand(
  'stop',
  'Stop the detached server and wait until Caddy and frps exit',
  (state) =>
    Effect.gen(function* stopDetached() {
      const previous = yield* stopServer(state);
      yield* Console.log(
        previous._tag === 'running' ? `Stopped (pid ${previous.pid}).` : 'Not running.',
      );
    }),
);

const status = stateDirCommand(
  'status',
  'Show whether the detached server runs: exit 0 if it does, 3 if not',
  (state) =>
    Effect.gen(function* printStatus() {
      const current = yield* serverStatus(state);
      if (current._tag === 'running') {
        yield* Console.log(
          `running: pid ${current.pid}, since ${current.since.toISOString()}, log ${state.log}`,
        );
        return;
      }
      yield* Console.log(
        current._tag === 'stale'
          ? `stopped (pid ${current.pid} in ${state.pid} is not this server)`
          : 'stopped',
      );
      process.exitCode = stoppedExitCode;
    }),
);

const check = Command.make('check', { config: configFlag }, ({ config }) =>
  Effect.gen(function* checkConfig() {
    const file = yield* configFileOf(Option.getOrUndefined(config), process.env);
    yield* loadServerConfig(file, process.env);
    yield* Console.log(`${file ?? 'WT_TUNNEL_SERVER_CONFIG'} is a valid server config`);
  }),
).pipe(Command.withDescription('Check the server config without starting anything'));

const cli = Command.make('wt-tunnel-server').pipe(
  Command.withDescription(
    'The wt-tunnel server: Caddy, frps and the sign-in service under one supervisor',
  ),
  Command.withSubcommands([start, stop, status, check]),
);

const run = (version: string) => Command.run(cli, { version });

export { run };
