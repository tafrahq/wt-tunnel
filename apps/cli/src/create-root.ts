import {
  ServerConfigFileJson,
  caFile,
  serverConfigFileName,
} from '@tafrahq/wt-tunnel-contract/server-config';
import type { ServerConfigFile } from '@tafrahq/wt-tunnel-contract/server-config';
import { Effect, FileSystem, Option, Path, Schema } from 'effect';

import { decodeDomains, generateRoot } from './ca.ts';
import { defaults, loadDeployConfig } from './config.ts';
import type { DeployConfig } from './config.ts';
import { InfraError } from './errors.ts';
import { folderMode, publicMode, secretMode } from './server-dir.ts';

/** Where the root's files go. */
interface RootTarget {
  readonly cert: string;
  readonly dir: string;
  readonly key: string;
}

/** What `ca create` was given. */
interface CreateRootInput {
  /** The deploy file, which may not exist yet. */
  readonly deployFile: string;
  readonly force: boolean;
}

/** The deploy file if it exists. Any other problem with it fails. */
const optionalDeploy = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.exists(file)).pipe(
    Effect.orElseSucceed(() => false),
    Effect.flatMap((exists) =>
      exists ? loadDeployConfig(file).pipe(Effect.map(Option.some)) : Effect.succeedNone,
    ),
  );

/** The server config in `dir`, if there is one: its domains and where its root's files are. */
const existingServerConfig = (dir: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(`${dir}/${serverConfigFileName}`)).pipe(
    Effect.option,
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (text) =>
          Schema.decodeUnknownEffect(ServerConfigFileJson)(text).pipe(
            Effect.map(Option.some),
            Effect.mapError(
              (schemaError) =>
                new InfraError({
                  message: `${dir}/${serverConfigFileName} is not a valid server config: ${schemaError.message}`,
                }),
            ),
          ),
      }),
    ),
  );

/** The domains: the server config's, else the deploy file's, which seed a new server folder. */
const rootDomains = (config: Option.Option<ServerConfigFile>, deploy: DeployConfig | undefined) => {
  if (Option.isSome(config)) {
    return Effect.succeed(config.value.domains);
  }
  return deploy?.domains === undefined
    ? Effect.fail(
        new InfraError({
          message:
            'no server config and no domains in the deploy file: add "domains" to wt-tunnel.deploy.json, the dev domains the root may sign for',
        }),
      )
    : decodeDomains(deploy.domains);
};

const exists = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.exists(file)).pipe(Effect.orElseSucceed(() => false));

/** Fails when the root's files exist, unless replacing them was asked for. */
const refuseReplacing = (target: RootTarget, force: boolean) =>
  Effect.all([exists(target.cert), exists(target.key)]).pipe(
    Effect.map(([cert, key]: readonly [boolean, boolean]): readonly string[] => [
      ...(cert ? [target.cert] : []),
      ...(key ? [target.key] : []),
    ]),
    Effect.filterOrFail(
      (existing: readonly string[]) => existing.length === 0 || force,
      (existing: readonly string[]) =>
        new InfraError({
          message: `${existing.join(' and ')} already exist. Replacing the root means every device that trusts it must trust the new one instead; pass --force to do that.`,
        }),
    ),
  );

/** Writes the root: the folder private, the key readable by its owner only. */
const writeRoot = (target: RootTarget, root: { readonly cert: string; readonly key: string }) =>
  Effect.gen(function* write() {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(target.dir, { mode: folderMode, recursive: true });
    yield* fs.chmod(target.dir, folderMode);
    yield* fs.writeFileString(target.key, root.key, { mode: secretMode });
    yield* fs.chmod(target.key, secretMode);
    yield* fs.writeFileString(target.cert, root.cert, { mode: publicMode });
  }).pipe(Effect.orDie);

/** The server folder, and where in it the root goes: where its config's `ca` points, if it has one. */
const rootTarget = (input: CreateRootInput, serverDir: string | undefined) =>
  Effect.gen(function* target() {
    const path = yield* Path.Path;
    const dir = path.resolve(
      serverDir ?? path.join(path.dirname(input.deployFile), defaults.serverDir),
    );
    const config = yield* existingServerConfig(dir);
    const ca = Option.isSome(config) ? config.value.ca : { cert: 'ca.crt', key: 'ca.key' };
    const found: RootTarget = { cert: caFile(dir, ca.cert), dir, key: caFile(dir, ca.key) };
    return { config, target: found };
  });

/**
 * Writes a new root where `deploy` reads it: ca.crt and ca.key in the server folder, or where an
 * existing server config's `ca` points. The domains come from that config, else the deploy file.
 * The name is the deploy file's ca.name, else its tunnel host. An existing root is replaced only
 * with `force`.
 */
const createRoot = (input: CreateRootInput) =>
  Effect.gen(function* create() {
    const deploy = Option.getOrUndefined(yield* optionalDeploy(input.deployFile));
    const { config, target } = yield* rootTarget(input, deploy?.serverDir);
    const domains = yield* rootDomains(config, deploy?.config);
    yield* refuseReplacing(target, input.force);
    const label = deploy?.config.ca?.name ?? deploy?.config.tunnelHost ?? domains[0];
    yield* writeRoot(target, yield* generateRoot({ domains, label }));
    return { cert: target.cert, domains, key: target.key, label } as const;
  });

export { createRoot };
export type { CreateRootInput };
