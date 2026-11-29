import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Array, Effect, FileSystem, Path, Schema } from 'effect';

import { AppLabel, EnvName, Port, ServerHost } from './domain.ts';
import { WtTunnelError } from './errors.ts';

const configFileName = 'wt-tunnel.json';

const AppConfig = Schema.Struct({
  /** Pin the port instead of letting wt-tunnel reserve one. */
  port: Schema.optionalKey(Port),
  portEnv: EnvName,
  /** `false` for services that only need a port, such as a database. */
  route: Schema.optionalKey(Schema.Boolean),
});

/** The tunnel server that every worktree's frpc connects to (docs/server-mode.md). */
const ServerConfig = Schema.Struct({
  host: ServerHost,
  port: Schema.optionalKey(Port),
});
type ServerConfig = typeof ServerConfig.Type;

const WtTunnelConfig = Schema.Struct({
  apps: Schema.Record(AppLabel, AppConfig),
  domain: Hostname,
  server: ServerConfig,
});
type WtTunnelConfig = typeof WtTunnelConfig.Type;

const ConfigJson = Schema.fromJsonString(WtTunnelConfig);

const firstDuplicate = <Value>(values: readonly Value[]) =>
  values.find((value, index) => values.indexOf(value) !== index);

/** What the schema cannot express: at least one app, and no port variable or pin used twice. */
const appsProblem = (apps: WtTunnelConfig['apps'], source: string): string | undefined => {
  const envs = Object.values(apps).map((app) => app.portEnv);
  if (!Array.isReadonlyArrayNonEmpty(envs)) {
    return `${source} must define at least one app`;
  }
  const duplicate = firstDuplicate(envs);
  if (duplicate !== undefined) {
    return `${source} uses portEnv ${duplicate} twice`;
  }
  const clash = firstDuplicate(
    Object.values(apps).flatMap((app) => (app.port === undefined ? [] : [app.port])),
  );
  return clash === undefined ? undefined : `${source} pins port ${clash} twice`;
};

const decodeConfig = (text: string, source: string) =>
  Effect.gen(function* decodeAndCheck() {
    const config = yield* Schema.decodeUnknownEffect(ConfigJson)(text).pipe(
      Effect.mapError(
        (schemaError) =>
          new WtTunnelError({ message: `${source} is not a valid config: ${schemaError.message}` }),
      ),
    );
    const problem = appsProblem(config.apps, source);
    if (problem !== undefined) {
      return yield* new WtTunnelError({ message: problem });
    }
    return config;
  });

/**
 * The worktree root: the nearest directory at or above `start` that holds wt-tunnel.json. Its
 * `.wt-tunnel/` holds the state of what it serves.
 */
const findRoot = (start: string) =>
  Effect.gen(function* walkUp() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    let dir = path.resolve(start);
    while (!(yield* fs.exists(path.join(dir, configFileName)).pipe(Effect.orDie))) {
      const parent = path.dirname(dir);
      if (parent === dir) {
        return yield* new WtTunnelError({
          message: `No ${configFileName} in ${start} or any directory above it. Run wt-tunnel-client from inside a checkout that has one.`,
        });
      }
      dir = parent;
    }
    return dir;
  });

/** The root containing `start` and the config in it. */
const loadWorkspace = (start: string) =>
  Effect.gen(function* readConfigFile() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* findRoot(start);
    const file = path.join(root, configFileName);
    const text = yield* fs.readFileString(file).pipe(Effect.orDie);
    const config = yield* decodeConfig(text, file);
    return { config, root };
  });

export { decodeConfig, loadWorkspace };
export type { ServerConfig, WtTunnelConfig };
