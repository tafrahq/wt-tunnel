import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { AllowList } from '@tafrahq/wt-tunnel-contract/server-config';
import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Effect, FileSystem, Path, Schema } from 'effect';

import {
  AlchemyName,
  Dns,
  FlyName,
  FlyRegion,
  ImageRef,
  MemoryMb,
  StateStore,
  repeatedZones,
} from './deployment.ts';
import type { Deployment } from './deployment.ts';
import { InfraError } from './errors.ts';

const deployFileName = 'wt-tunnel.deploy.json';

const defaults = {
  memoryMb: 512,
  serverDir: '.server',
  stack: 'wt-tunnel-server',
  stage: 'prod',
} as const;

/** The image a release of this CLI deploys unless the config pins another. */
const releaseImage = (version: string) => `ghcr.io/tafrahq/wt-tunnel-server:${version}`;

/**
 * `wt-tunnel.deploy.json`: where and how the server runs. What it serves is in the server folder,
 * `.server/` by default.
 */
/**
 * The root of a new server folder: an existing root's files, relative to the deploy file, or for a
 * new root, its label, `wt-tunnel root (<name>)`.
 */
const RootSeed = Schema.Struct({
  cert: Schema.optionalKey(Schema.NonEmptyString),
  key: Schema.optionalKey(Schema.NonEmptyString),
  name: Schema.optionalKey(Schema.NonEmptyString),
});

const DeployConfig = Schema.Struct({
  /** Who may sign in, for a new server folder. Once it exists, its config's `allow` is used. */
  allow: Schema.optionalKey(AllowList),
  /**
   * The sign-in host, shared by every dev domain and outside all of them: `authHost` in the server
   * folder's config, which must name the same host.
   */
  authHost: Hostname,
  ca: Schema.optionalKey(RootSeed),
  /** Who creates the records in each zone the record names sit in. */
  dns: Dns,
  /** The dev domains of a new server folder. Once it exists, its config's `domains` are used. */
  domains: Schema.optionalKey(Schema.NonEmptyArray(Hostname)),
  image: Schema.optionalKey(ImageRef),
  /**
   * Where the server runs, by `provider`. Fly.io is the only one for now; another would add its own
   * shape here.
   */
  server: Schema.Struct({
    app: FlyName,
    memoryMb: Schema.optionalKey(MemoryMb),
    org: FlyName,
    provider: Schema.Literal('flyio'),
    region: FlyRegion,
  }),
  /** The folder uploaded to the Machine, relative to this file. */
  serverDir: Schema.optionalKey(Schema.NonEmptyString),
  stack: Schema.optionalKey(AlchemyName),
  stage: Schema.optionalKey(AlchemyName),
  state: StateStore,
  /** The name tunnel clients connect to: `server.host` in their wt-tunnel.json. */
  tunnelHost: Hostname,
});
type DeployConfig = typeof DeployConfig.Type;

const DeployConfigJson = Schema.fromJsonString(DeployConfig);

/**
 * Blanks out `//` and `/* *\/` comments outside strings, keeping every newline and column, so the
 * config file can explain itself and JSON errors still point at the right place.
 */
const blankComments = (text: string) =>
  text.replaceAll(
    /(?<quoted>"(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu,
    (match, quoted?: string) => quoted ?? match.replaceAll(/[^\n]/gu, ' '),
  );

const decodeDeployConfig = (text: string, source: string) =>
  Schema.decodeUnknownEffect(DeployConfigJson)(blankComments(text), { errors: 'all' }).pipe(
    Effect.mapError(
      (schemaError) =>
        new InfraError({ message: `${source} is not a valid config: ${schemaError.message}` }),
    ),
    Effect.flatMap((config) => {
      const problems = repeatedZones(config.dns);
      return problems.length === 0
        ? Effect.succeed(config)
        : Effect.fail(
            new InfraError({
              message: `${source} is not a valid config: ${problems.join('; ')}`,
            }),
          );
    }),
  );

/** The deploy file, its directory, its decoded content, and the server folder it names. */
const loadDeployConfig = (configFile: string) =>
  Effect.gen(function* loadConfig() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.resolve(configFile);
    const text = yield* fs.readFileString(file).pipe(
      Effect.mapError(
        () =>
          new InfraError({
            message: `cannot read ${file}. Pass --config <file>, or run \`wt-tunnel init\` to write a starter ${deployFileName}.`,
          }),
      ),
    );
    const config = yield* decodeDeployConfig(text, file);
    const dir = path.dirname(file);
    return {
      config,
      dir,
      file,
      serverDir: path.resolve(dir, config.serverDir ?? defaults.serverDir),
    };
  });

/** A loaded deploy file. */
interface LoadedDeploy {
  readonly config: DeployConfig;
  /** The deploy file's directory, where relative paths in it start. */
  readonly dir: string;
  readonly file: string;
  /** The server folder, absolute. */
  readonly serverDir: string;
}

/** The deployment: the deploy file with every default filled in, and the names the server serves. */
const resolveDeployment = (
  config: DeployConfig,
  server: Pick<ServerConfig, 'domains'>,
  version: string,
): Deployment => ({
  authHost: config.authHost,
  dns: config.dns,
  domains: server.domains,
  fly: {
    app: config.server.app,
    memoryMb: config.server.memoryMb ?? defaults.memoryMb,
    org: config.server.org,
    region: config.server.region,
  },
  image: config.image ?? releaseImage(version),
  stack: config.stack ?? defaults.stack,
  stage: config.stage ?? defaults.stage,
  state: config.state,
  tunnelHost: config.tunnelHost,
});

export {
  blankComments,
  decodeDeployConfig,
  defaults,
  deployFileName,
  loadDeployConfig,
  releaseImage,
  resolveDeployment,
};
export type { DeployConfig, LoadedDeploy };
