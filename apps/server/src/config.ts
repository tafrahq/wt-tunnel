import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { readServerConfig, serverConfigFileName } from '@tafrahq/wt-tunnel-contract/server-config';
import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Effect } from 'effect';

import { ServerError } from './errors.ts';
import { readRootCa } from './root-ca.ts';

const readText = (file: string) => Effect.tryPromise(() => readFile(file, 'utf8'));

/** Decodes a config's text; `dir` is where its `ca` paths are relative to. */
const decodeServerConfig = (text: string, source: string, dir: string) =>
  readServerConfig({ dir, read: readText, source, text }).pipe(
    Effect.mapError(({ message }: { readonly message: string }) => new ServerError({ message })),
    Effect.tap((config) =>
      Effect.try({
        catch: () =>
          new ServerError({ message: `${source}: ca.cert is not a readable certificate` }),
        try: () => readRootCa(config),
      }),
    ),
  );
const configEnv = 'WT_TUNNEL_SERVER_CONFIG';

type Env = Readonly<Record<string, string | undefined>>;

const isDirectory = (path: string) =>
  Effect.tryPromise(async () => {
    const stats = await stat(path);
    return stats.isDirectory();
  }).pipe(Effect.orElseSucceed(() => false));

const exists = (path: string) =>
  Effect.tryPromise(() => stat(path)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/**
 * `--config` wins: a file, or a directory that holds wt-tunnel-server.json. Then
 * WT_TUNNEL_SERVER_CONFIG, then ./wt-tunnel-server.json if it exists. Undefined means the JSON
 * comes from the environment.
 */
const configFileOf = (flag: string | undefined, env: Env) =>
  Effect.gen(function* findConfig() {
    if (flag !== undefined) {
      return (yield* isDirectory(flag)) ? join(flag, serverConfigFileName) : flag;
    }
    const fromEnv = (env[configEnv] ?? '') !== '';
    return !fromEnv && (yield* exists(serverConfigFileName)) ? serverConfigFileName : flag;
  });

const readConfigFile = (file: string) =>
  Effect.tryPromise({
    catch: (cause) => new ServerError({ message: `cannot read ${file}: ${String(cause)}` }),
    try: () => readFile(file, 'utf8'),
  }).pipe(Effect.flatMap((text) => decodeServerConfig(text, file, dirname(file))));

/**
 * Reads `file`, or without one the JSON in WT_TUNNEL_SERVER_CONFIG, whose `ca` paths are relative
 * to the current directory.
 */
const loadServerConfig = (file: string | undefined, env: Env) => {
  if (file !== undefined) {
    return readConfigFile(file);
  }
  const text = env[configEnv];
  return text === undefined || text === ''
    ? Effect.fail(
        new ServerError({
          message: `pass --config <file or directory>, set ${configEnv}, or run in a directory that holds ${serverConfigFileName}`,
        }),
      )
    : decodeServerConfig(text, configEnv, process.cwd());
};

/** An email passes when Google verified it and it, or its domain, is listed. */
const isAllowed = (allow: ServerConfig['allow'], email: string, emailVerified: boolean) => {
  if (!emailVerified) {
    return false;
  }
  const address = email.toLowerCase();
  const domain = address.slice(address.lastIndexOf('@') + 1);
  return (
    (allow.emails ?? []).some((listed) => listed.toLowerCase() === address) ||
    (allow.emailDomains ?? []).some((listed) => listed === domain)
  );
};

export { configFileOf, decodeServerConfig, isAllowed, loadServerConfig };
