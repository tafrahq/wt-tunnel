import { rootProblems } from '@tafrahq/wt-tunnel-contract/root-ca';
import { serverConfigFileName } from '@tafrahq/wt-tunnel-contract/server-config';
import { Console, Effect, FileSystem, Option, Path, Redacted, Schema } from 'effect';

import { loadDeployConfig, resolveDeployment } from './config.ts';
import type { LoadedDeploy } from './config.ts';
import { createdSummary, draftServerDir } from './create-server-dir.ts';
import type { Ask } from './create-server-dir.ts';
import type { Deployment } from './deployment.ts';
import { InfraError } from './errors.ts';
import { checkEnv, stackEnv } from './secrets.ts';
import type { Env } from './secrets.ts';
import { seedDrift } from './seed-drift.ts';
import type { Drift } from './seed-drift.ts';
import {
  checkServerFiles,
  hasServerConfig,
  readServerDir,
  serverFile,
  textOf,
  writeServerDir,
} from './server-dir.ts';
import type { ServerDir, ServerFile } from './server-dir.ts';

/** The server config as plain JSON, to rewrite some keys and keep the rest as they are. */
const ConfigJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

/**
 * What a command does when the server folder has no config yet: `create` writes it (deploy and
 * prepare), `preview` builds it in memory only (plan), `require` fails (everything else).
 */
type Missing = 'create' | 'preview' | 'require';

interface ServerDirRequest {
  readonly ask: Ask;
  readonly env: Env;
  /** Copy the deploy file's `domains` and `allow` into an existing server config. */
  readonly force?: boolean;
  readonly loaded: LoadedDeploy;
  readonly missing: Missing;
}

/** The text of the deploy file's `ca.cert`, if it names one that can be read. */
const seededCert = (loaded: LoadedDeploy) =>
  Effect.gen(function* read() {
    const { cert } = loaded.config.ca ?? {};
    if (cert === undefined) {
      return Option.none();
    }
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString(path.resolve(loaded.dir, cert)).pipe(Effect.option);
  });

/** The fields `--force` copies into an existing server config. Never `ca`: see the warning. */
const copyable = (drift: readonly Drift[]) =>
  [...new Set(drift.map(({ field }) => field))].filter(
    (field): field is 'allow' | 'domains' => field !== 'ca',
  );

/** The config file with the deploy file's values for `fields`, every other key kept as it is. */
const withSeeds = (
  file: ServerFile,
  seeds: LoadedDeploy['config'],
  fields: readonly ('allow' | 'domains')[],
) =>
  Schema.decodeUnknownEffect(ConfigJson)(textOf(file)).pipe(
    Effect.orDie,
    Effect.map((json) => {
      const copied = Object.fromEntries(fields.map((field) => [field, seeds[field]]));
      const indent = 2;
      return serverFile(
        file.name,
        `${JSON.stringify({ ...json, ...copied }, undefined, indent)}\n`,
        file.mode,
      );
    }),
  );

/** Writes the folder's config file from `files` over the one on disk, with its mode. */
const writeConfigFile = (dir: string, files: readonly ServerFile[]) =>
  Effect.gen(function* write() {
    const updated = files.find((file) => file.name === serverConfigFileName);
    if (updated === undefined) {
      return;
    }
    const fs = yield* FileSystem.FileSystem;
    const target = (yield* Path.Path).join(dir, serverConfigFileName);
    yield* fs.writeFile(target, Buffer.from(updated.base64, 'base64')).pipe(Effect.orDie);
    yield* fs.chmod(target, updated.mode).pipe(Effect.orDie);
  });

/**
 * Fails when the deploy file's domains are not all ones the current root may sign for. `ca create`
 * signs for the server config's domains, so the way out is to add them there first.
 */
const refuseUncoveredDomains = (request: ServerDirRequest, server: ServerDir) => {
  const { authHost, domains = [] } = request.loaded.config;
  const problems = rootProblems({
    cert: server.config.ca.cert,
    domains,
    key: Redacted.value(server.config.ca.key),
  });
  const file = `${server.dir}/${serverConfigFileName}`;
  return problems.length === 0
    ? Effect.void
    : Effect.fail(
        new InfraError({
          message: `--force cannot copy domains into ${file}: ${problems.join('; ')}. The root's name constraints are signed into it, so it needs a new root: set domains in ${file} to ${domains.join(', ')}, run wt-tunnel ca create --force, which signs for that config's domains, deploy, then trust the new root on each device from https://${authHost}/ca. Nothing was written.`,
        }),
      );
};

/**
 * Copies `fields` from the deploy file into the server config: checks the folder with the new
 * config first, so a change the root cannot sign for stops before anything is written.
 */
const copySeeds = (
  request: ServerDirRequest,
  server: ServerDir,
  fields: readonly ('allow' | 'domains')[],
) =>
  Effect.gen(function* copy() {
    const { config: deploy } = request.loaded;
    if (fields.includes('domains')) {
      yield* refuseUncoveredDomains(request, server);
    }
    const files = yield* Effect.all(
      server.files.map((file) =>
        file.name === serverConfigFileName ? withSeeds(file, deploy, fields) : Effect.succeed(file),
      ),
    );
    const checked = yield* checkServerFiles({ deploy, dir: server.dir, files });
    yield* writeConfigFile(server.dir, files);
    yield* Console.log(
      `Copied ${fields.join(' and ')} from the deploy file into ${server.dir}/${serverConfigFileName}.`,
    );
    return checked;
  });

/** How to resolve what is left: copy the settings with --force; a root is replaced on purpose only. */
const driftAdvice = (drift: readonly Drift[]) => [
  ...(copyable(drift).length > 0
    ? [
        `To copy ${copyable(drift).join(' and ')} from the deploy file into it, run wt-tunnel deploy --force (or prepare --force). Otherwise make the deploy file match.`,
      ]
    : []),
  ...(drift.some(({ field }) => field === 'ca')
    ? [
        'A deploy never replaces the root, which every device trusts. For a new one, run wt-tunnel ca create --force, deploy, then trust it on each device; or remove ca from the deploy file.',
      ]
    : []),
];

/** Warns about what the deploy file says differently from the server config, and what to do. */
const warnOnDrift = (dir: string, drift: readonly Drift[]) =>
  drift.length === 0
    ? Effect.void
    : Console.warn(
        [
          `Warning: the deploy file differs from ${dir}/${serverConfigFileName}, which decides what the server does:`,
          ...drift.map(({ message }) => `  - ${message}`),
          ...driftAdvice(drift),
        ].join('\n'),
      );

/**
 * Reads and checks the existing folder. With `force`, the deploy file's `domains` and `allow` are
 * copied into its config; otherwise it is never rewritten, and differences only warn.
 */
const existingServerDir = (request: ServerDirRequest) =>
  Effect.gen(function* existing() {
    const { loaded } = request;
    const read = yield* readServerDir(loaded.serverDir, loaded.config);
    const cert = Option.getOrUndefined(yield* seededCert(loaded));
    const drift = seedDrift(loaded.config, read.config, cert);
    const fields = request.force === true ? copyable(drift) : [];
    const server = fields.length === 0 ? read : yield* copySeeds(request, read, fields);
    yield* warnOnDrift(
      server.dir,
      drift.filter(({ field }) => field === 'ca' || !fields.includes(field)),
    );
    if (server.unreferenced.length > 0) {
      yield* Console.log(
        `Uploading ${server.unreferenced.join(', ')} from ${loaded.serverDir} as well; the server config names none of them.`,
      );
    }
    return server;
  });

/** Drafts a new folder, checks it like an existing one, then writes it or only previews it. */
const newServerDir = (request: ServerDirRequest) =>
  Effect.gen(function* create() {
    const { loaded } = request;
    const draft = yield* draftServerDir({
      ask: request.ask,
      deploy: loaded.config,
      deployDir: loaded.dir,
      env: request.env,
      serverDir: loaded.serverDir,
    });
    const server = yield* checkServerFiles({
      deploy: loaded.config,
      dir: loaded.serverDir,
      files: draft.files,
    });
    if (request.missing === 'create') {
      yield* writeServerDir(loaded.serverDir, draft.files);
      yield* Console.log(
        createdSummary({ authHost: server.config.authHost, draft, serverDir: loaded.serverDir }),
      );
    } else {
      yield* Console.log(
        `${loaded.serverDir} has no server config yet; deploy would create it.${draft.generated.length === 0 ? '' : ` This plan uses a ${draft.generated.join(', ')} made for the preview only; deploy makes its own.`} Nothing was written.`,
      );
    }
    return server;
  });

/** The server folder, checked, creating it or previewing it as the command asks. */
const serverDirFor = (request: ServerDirRequest) =>
  Effect.gen(function* serverDir() {
    if (yield* hasServerConfig(request.loaded.serverDir)) {
      return yield* existingServerDir(request);
    }
    if (request.missing === 'require') {
      return yield* new InfraError({
        message: `${request.loaded.serverDir} has no server config; run wt-tunnel deploy to create it`,
      });
    }
    return yield* newServerDir(request);
  });

/** What every alchemy run needs: where to run, the deployment, and the stack's environment. */
interface Prepared {
  readonly cwd: string;
  readonly deployment: Deployment;
  readonly env: Env;
}

/** Loads the deploy file, checks the environment, then reads, creates or previews the folder. */
const prepare = (input: {
  readonly ask: Ask;
  readonly config: string;
  readonly env: Env;
  readonly force?: boolean;
  readonly missing: Missing;
  readonly version: string;
}) =>
  Effect.gen(function* prepareRun() {
    const loaded = yield* loadDeployConfig(input.config);
    yield* checkEnv(loaded.config, input.env);
    const server = yield* serverDirFor({ ...input, loaded });
    const deployment = resolveDeployment(loaded.config, server.config, input.version);
    const prepared: Prepared = {
      cwd: loaded.dir,
      deployment,
      env: stackEnv(deployment, server.files, input.env),
    };
    return prepared;
  });

export { prepare, serverDirFor };
export type { Missing, Prepared };
