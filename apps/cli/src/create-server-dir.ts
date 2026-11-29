import { randomBytes } from 'node:crypto';

import { serverConfigFileName } from '@tafrahq/wt-tunnel-contract/server-config';
import { Effect, FileSystem, Path } from 'effect';
import type { Prompt } from 'effect/cli';

import { decodeDomains, generateRoot } from './ca.ts';
import type { DeployConfig } from './config.ts';
import { failWith, InfraError } from './errors.ts';
import { gatherProviders, missingProviderVariables, providerSteps } from './providers.ts';
import type { Env } from './providers.ts';
import { publicMode, secretMode, serverFile } from './server-dir.ts';
import type { ServerFile } from './server-dir.ts';

/** How to ask the user for what the flags and the environment leave out. */
interface Ask {
  /** Whether anyone can answer: stdin is a terminal. */
  readonly interactive: boolean;
  readonly line: (message: string) => Effect.Effect<string, InfraError, Prompt.Environment>;
  /** Hidden input, for a secret. */
  readonly secret: (message: string) => Effect.Effect<string, InfraError, Prompt.Environment>;
}

/** Where the deploy found the root, or that it made a new one. */
type RootOrigin =
  | { readonly kind: 'found'; readonly cert: string; readonly key: string }
  | { readonly kind: 'generated' };

/** A folder ready to write, and what the summary says about it. */
interface Draft {
  readonly files: readonly ServerFile[];
  /** Values made for this folder rather than taken from the flags or the environment. */
  readonly generated: readonly string[];
  readonly root: RootOrigin;
}

const secretBytes = 32;
const indent = 2;
/** 43 base64url characters: above both the token's 16 and the auth secret's 32. */
const generateSecret = () => randomBytes(secretBytes).toString('base64url');

const isSet = (env: Env, name: string) => (env[name] ?? '') !== '';

/** The deploy file fields a new folder needs that it leaves out. */
const missingFields = (deploy: DeployConfig) => [
  ...(deploy.domains === undefined ? ['domains'] : []),
  ...(deploy.allow === undefined ? ['allow'] : []),
];

/** "Add domains to the deploy file. Set GOOGLE_CLIENT_ID." for whichever list is not empty. */
const whatIsMissing = (fields: readonly string[], variables: readonly string[]) =>
  [
    ...(fields.length === 0 ? [] : [`Add ${fields.join(' and ')} to the deploy file.`]),
    ...(variables.length === 0 ? [] : [`Set ${variables.join(', ')} in the environment.`]),
  ].join(' ');

/**
 * What the server serves: the dev domains, the allow list and the sign-in host from the deploy
 * file, and the sign-in providers from the environment, else prompts. Fails naming everything
 * missing: a field the deploy file leaves out, or, without a terminal, a provider variable.
 */
const gatherSettings = (input: {
  readonly ask: Ask;
  readonly deploy: DeployConfig;
  readonly env: Env;
}) =>
  Effect.gen(function* gather() {
    const { ask, deploy, env } = input;
    const fields = missingFields(deploy);
    const variables = ask.interactive ? [] : missingProviderVariables(env);
    if (deploy.domains === undefined || deploy.allow === undefined || variables.length > 0) {
      return yield* new InfraError({
        message: `the server folder does not exist yet. ${whatIsMissing(fields, variables)} Sign-in providers:\n${providerSteps(deploy.authHost)}`,
      });
    }
    return {
      allow: deploy.allow,
      authHost: deploy.authHost,
      domains: deploy.domains,
      providers: yield* gatherProviders(env, ask, deploy.authHost),
    };
  });

const readText = (file: string, what: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
    failWith(`cannot read ${what} at ${file}`),
  );

const firstExisting = (files: readonly string[]) =>
  FileSystem.FileSystem.use((fs) =>
    Effect.findFirst(files, (file) => fs.exists(file).pipe(Effect.orElseSucceed(() => false))),
  ).pipe(Effect.map((found) => (found._tag === 'Some' ? found.value : undefined)));

interface RootInput {
  readonly deploy: DeployConfig;
  readonly deployDir: string;
  readonly domains: readonly string[];
  readonly env: Env;
  readonly serverDir: string;
}

/** The deploy file's `ca.cert` and `ca.key`, resolved against its directory. */
const seededRoot = (input: RootInput) =>
  Path.Path.use((path) => {
    const { cert, key } = input.deploy.ca ?? {};
    return Effect.succeed({
      cert: cert === undefined ? undefined : path.resolve(input.deployDir, cert),
      key: key === undefined ? undefined : path.resolve(input.deployDir, key),
    });
  });

/** Where an existing root's certificate and key are, if anywhere. */
const rootSources = (input: RootInput) =>
  Effect.gen(function* sources() {
    const path = yield* Path.Path;
    const near = (name: string) => [
      path.join(input.serverDir, name),
      path.join(input.deployDir, name),
    ];
    const seeded = yield* seededRoot(input);
    const keyFromEnv = isSet(input.env, 'WT_CA_KEY') && seeded.key === undefined;
    const keyFile =
      seeded.key ??
      (isSet(input.env, 'WT_CA_KEY_FILE') ? input.env.WT_CA_KEY_FILE : undefined) ??
      (yield* firstExisting(near('ca.key')));
    return {
      certFile: seeded.cert ?? (yield* firstExisting(near('ca.crt'))),
      keyFile: keyFromEnv ? undefined : keyFile,
      keySource: keyFromEnv ? 'WT_CA_KEY' : keyFile,
    };
  });

/** A new root's label: the deploy file's `ca.name`, else its tunnel host. */
const rootLabel = (deploy: DeployConfig) => deploy.ca?.name ?? deploy.tunnelHost;

const onlyOneProblem = (certFile: string | undefined, keySource: string, serverDir: string) =>
  certFile === undefined
    ? `found the root key (${keySource}) but no certificate. Set ca.cert in the deploy file, or put ca.crt in ${serverDir}.`
    : `found the root certificate ${certFile} but no key. Set ca.key in the deploy file, set WT_CA_KEY or WT_CA_KEY_FILE, or put ca.key in ${serverDir}. wt-tunnel will not make a new root in its place: devices that trust the old one would not trust the new one. To start over with a new root, remove the certificate.`;

/**
 * The root, decided so that a root devices already trust is never silently replaced. The cert comes
 * from the deploy file's ca.cert, else ca.crt in the server folder or next to the deploy file. The
 * key comes from its ca.key, WT_CA_KEY, WT_CA_KEY_FILE, else ca.key in the same places. With both,
 * they are used; with neither, a new root is made; with only one, the deploy stops.
 */
const resolveRoot = (input: RootInput) =>
  Effect.gen(function* root() {
    const { certFile, keyFile, keySource } = yield* rootSources(input);
    if (certFile !== undefined && keySource !== undefined) {
      const origin: RootOrigin = { cert: certFile, key: keySource, kind: 'found' };
      return {
        cert: yield* readText(certFile, 'the root certificate'),
        key:
          keyFile === undefined
            ? (input.env.WT_CA_KEY ?? '')
            : yield* readText(keyFile, 'the root key'),
        origin,
      };
    }
    if (certFile === undefined && keySource === undefined) {
      const domains = yield* decodeDomains(input.domains);
      const origin: RootOrigin = { kind: 'generated' };
      return { ...(yield* generateRoot({ domains, label: rootLabel(input.deploy) })), origin };
    }
    return yield* new InfraError({
      message: onlyOneProblem(certFile, keySource ?? '', input.serverDir),
    });
  });

/**
 * A new server folder, in memory: the config from the deploy file, the environment and prompts,
 * generated secrets where the environment has none, and the root's files.
 */
const draftServerDir = (input: {
  readonly ask: Ask;
  readonly deploy: DeployConfig;
  readonly deployDir: string;
  readonly env: Env;
  readonly serverDir: string;
}) =>
  Effect.gen(function* draft() {
    const settings = yield* gatherSettings(input);
    const root = yield* resolveRoot({ ...input, domains: settings.domains });
    const secret = (name: string, field: string) =>
      isSet(input.env, name)
        ? { generated: [], value: input.env[name] ?? '' }
        : { generated: [field], value: generateSecret() };
    const tunnelToken = secret('WT_TUNNEL_SERVER_TOKEN', 'tunnelToken');
    const authSecret = secret('WT_AUTH_SECRET', 'authSecret');
    const config = {
      allow: settings.allow,
      authHost: settings.authHost,
      authSecret: authSecret.value,
      ca: { cert: 'ca.crt', key: 'ca.key' },
      domains: settings.domains,
      providers: settings.providers,
      tunnelToken: tunnelToken.value,
    };
    const files: readonly ServerFile[] = [
      serverFile('ca.crt', root.cert, publicMode),
      serverFile('ca.key', root.key, secretMode),
      serverFile(
        serverConfigFileName,
        `${JSON.stringify(config, undefined, indent)}\n`,
        secretMode,
      ),
    ];
    const result: Draft = {
      files,
      generated: [
        ...tunnelToken.generated,
        ...authSecret.generated,
        ...(root.origin.kind === 'generated' ? ['the root CA'] : []),
      ],
      root: root.origin,
    };
    return result;
  });

/** What `deploy` tells the user after it creates the folder. */
const createdSummary = (input: {
  readonly authHost: string;
  readonly draft: Draft;
  readonly serverDir: string;
}) =>
  [
    `Created ${input.serverDir}: ${input.draft.files.map(({ name }) => name).join(', ')}.`,
    input.draft.generated.length === 0
      ? 'Nothing was generated: every value came from the flags, the environment or existing files.'
      : `Generated: ${input.draft.generated.join(', ')}.`,
    ...(input.draft.root.kind === 'found'
      ? [`The root CA is ${input.draft.root.cert}, with its key from ${input.draft.root.key}.`]
      : []),
    `It holds secrets in plain text. Back it up somewhere safe, such as a secret manager, and never commit it. Edit ${serverConfigFileName} there and run wt-tunnel deploy again to change what the server does.`,
    ...(input.draft.generated.includes('tunnelToken')
      ? [`Tunnel clients need tunnelToken from ${serverConfigFileName} as WT_TUNNEL_SERVER_TOKEN.`]
      : []),
    `After the deploy, open https://${input.authHost}/ca on each device that opens dev URLs to trust the root.`,
  ].join('\n');

export { createdSummary, draftServerDir };
export type { Ask, Draft };
