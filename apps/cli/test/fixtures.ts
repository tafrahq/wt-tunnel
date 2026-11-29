import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Effect } from 'effect';

import { generateRoot } from '../src/ca.ts';
import { loadDeployConfig } from '../src/config.ts';
import type { LoadedDeploy } from '../src/config.ts';
import type { Ask } from '../src/create-server-dir.ts';
import { InfraError } from '../src/errors.ts';
import { serverDirFor } from '../src/prepare.ts';
import type { Missing } from '../src/prepare.ts';

/** A fresh directory, deleted when the test's scope closes. */
const tmpDir = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), 'wt-tunnel-'))),
  (dir) => Effect.promise(() => rm(dir, { force: true, recursive: true })),
);

const permissionBits = 0o777;

/** The permission bits of each path. */
const modesOf = (paths: readonly string[]) =>
  Effect.promise(() =>
    Promise.all(
      paths.map(async (path) => {
        const info = await stat(path);
        return info.mode & permissionBits;
      }),
    ),
  );

const readText = (file: string) => Effect.promise(() => readFile(file, 'utf8'));
const listDir = (dir: string) => Effect.promise(() => readdir(dir));

/** A complete wt-tunnel.deploy.json, as a user would write it. */
const deployConfigJson = {
  allow: { emailDomains: ['team.example.test'], emails: ['someone@example.test'] },
  authHost: 'auth.example.test',
  dns: [
    { provider: 'cloudflare', zone: 'example.test', zoneId: 'fedcba9876543210fedcba9876543210' },
  ],
  domains: ['dev.example.test'],
  server: { app: 'wt-tunnel-test', org: 'example', provider: 'flyio', region: 'ams' },
  state: { accountId: '0123456789abcdef0123456789abcdef', provider: 'cloudflare' },
  tunnelHost: 'tunnel.example.test',
};

/** A deployment directory holding only the deploy file above, changed by `overrides`. */
const deployDirWith = (overrides: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* withDeployFile() {
    const dir = yield* tmpDir;
    yield* Effect.promise(() =>
      writeFile(
        join(dir, 'wt-tunnel.deploy.json'),
        JSON.stringify({ ...deployConfigJson, ...overrides }),
      ),
    );
    return dir;
  });

/** A deployment directory holding only the deploy file above. */
const deployDir = deployDirWith({});

/** What the server serves, for tests that need only the names. */
const serverNames = {
  domains: [Hostname.make('dev.example.test')] as const,
};

/** The secrets every run with Cloudflare DNS and state needs. */
const secretEnv = { CLOUDFLARE_API_TOKEN: 'cloudflare-token', FLY_API_TOKEN: 'fly-token' };

/** What creating a server folder takes from the environment. */
const creationEnv = {
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
};

/** Answers prompts from `answers`, by the start of the message, and records what was asked. */
const fakeAsk = (answers: Readonly<Record<string, string>>, interactive = true) => {
  const asked: string[] = [];
  /** Records each prompt, a hidden one prefixed `hidden: `. */
  const answer = (prefix: string) => (message: string) => {
    asked.push(`${prefix}${message}`);
    const key = Object.keys(answers).find((start) => message.startsWith(start));
    return key === undefined
      ? Effect.fail(new InfraError({ message: `unexpected prompt: ${message}` }))
      : Effect.succeed(answers[key] ?? '');
  };
  const ask: Ask = { interactive, line: answer(''), secret: answer('hidden: ') };
  return { ask, asked };
};

/** A new root for dev.example.test, named `label`. */
const testRoot = (label: string) =>
  generateRoot({ domains: [Hostname.make('dev.example.test')], label });

/** A user who is not at a terminal. */
const noTerminal = fakeAsk({}, false).ask;

/** Reads, creates or previews the server folder of the deploy file in `dir`, as a deploy would. */
const prepareServerDir = (
  dir: string,
  options: {
    readonly ask?: Ask;
    readonly env?: Readonly<Record<string, string>>;
    readonly force?: boolean;
    readonly missing?: Missing;
  } = {},
) =>
  loadDeployConfig(join(dir, 'wt-tunnel.deploy.json')).pipe(
    Effect.flatMap((loaded: LoadedDeploy) =>
      serverDirFor({
        ask: options.ask ?? noTerminal,
        env: options.env ?? creationEnv,
        force: options.force ?? false,
        loaded,
        missing: options.missing ?? 'create',
      }),
    ),
  );

export {
  creationEnv,
  deployConfigJson,
  deployDir,
  deployDirWith,
  fakeAsk,
  listDir,
  modesOf,
  noTerminal,
  prepareServerDir,
  readText,
  secretEnv,
  serverNames,
  testRoot,
  tmpDir,
};
