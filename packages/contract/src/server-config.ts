import { isAbsolute, join } from 'node:path';

import { Effect, Redacted, Schema } from 'effect';

import { Hostname } from './index.ts';

const authSecretMinLength = 32;
const tunnelTokenMinLength = 16;

/** The name `wt-tunnel deploy` writes the config under, and the server looks for by default. */
const serverConfigFileName = 'wt-tunnel-server.json';

const Email = Schema.String.check(Schema.isPattern(/^[^@\s]+@[^@\s]+$/u));

const Secret = (minLength: number) =>
  Schema.RedactedFromValue(Schema.String.check(Schema.isMinLength(minLength)));

const pemMarkers = {
  cert: /-----BEGIN CERTIFICATE-----/u,
  key: /-----BEGIN (?:EC |RSA )?PRIVATE KEY-----/u,
} as const;

const AllowList = Schema.Struct({
  emailDomains: Schema.optionalKey(Schema.Array(Hostname)),
  emails: Schema.optionalKey(Schema.Array(Email)),
}).check(
  Schema.makeFilter(
    (allow) =>
      (allow.emails?.length ?? 0) + (allow.emailDomains?.length ?? 0) > 0 ||
      'allow lists no emails and no email domains',
  ),
);

const OAuthClient = {
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.RedactedFromValue(Schema.NonEmptyString),
};

/** The sign-in providers a user may pick from, in the order the sign-in page lists them. */
const providerIds = ['google', 'github', 'microsoft', 'cloudflare'] as const;
type ProviderId = (typeof providerIds)[number];

/**
 * Where people sign in. Each provider is optional, and at least one must be set. `microsoft` takes
 * the Entra ID tenant (default `common`, any account). `cloudflare` is a Cloudflare Access OIDC app
 * in the Zero Trust team at `teamDomain`, such as `acme.cloudflareaccess.com`.
 */
const MicrosoftClient = Schema.Struct({
  ...OAuthClient,
  tenantId: Schema.optionalKey(Schema.NonEmptyString),
});

const Providers = Schema.Struct({
  cloudflare: Schema.optionalKey(Schema.Struct({ ...OAuthClient, teamDomain: Hostname })),
  github: Schema.optionalKey(Schema.Struct(OAuthClient)),
  google: Schema.optionalKey(Schema.Struct(OAuthClient)),
  microsoft: Schema.optionalKey(MicrosoftClient),
}).check(
  Schema.makeFilter(
    (providers) =>
      providerIds.some((id) => providers[id] !== undefined) ||
      `providers sets none of ${providerIds.join(', ')}`,
  ),
);
type Providers = typeof Providers.Type;

/**
 * The tunnel server's config file. The server decodes it at startup; the wt-tunnel CLI writes it
 * and checks it against this same schema before deploying.
 */
const ServerConfigFile = Schema.Struct({
  allow: AllowList,
  /** The sign-in host, shared by every dev domain. */
  authHost: Hostname,
  /** Keys Better Auth and the dev-domain session cookie. */
  authSecret: Secret(authSecretMinLength),
  /**
   * The name-constrained root that issues every dev-host certificate: its PEM files, relative to
   * the config file's directory.
   */
  ca: Schema.Struct({ cert: Schema.NonEmptyString, key: Schema.NonEmptyString }),
  domains: Schema.NonEmptyArray(Hostname),
  providers: Providers,
  /** Shared secret that frpc presents to frps. */
  tunnelToken: Secret(tunnelTokenMinLength),
});
type ServerConfigFile = typeof ServerConfigFile.Type;

const ServerConfigFileJson = Schema.fromJsonString(ServerConfigFile);

/** The config as the server holds it: the root's PEM text in place of its file names. */
interface ServerConfig extends Omit<ServerConfigFile, 'ca'> {
  readonly ca: { readonly cert: string; readonly key: Redacted.Redacted };
}

const { TaggedError: taggedErrorClass } = Schema;

class ServerConfigError extends taggedErrorClass<ServerConfigError>()('ServerConfigError', {
  message: Schema.String,
}) {}

/** Where a `ca` path in a config file in `dir` points. */
const caFile = (dir: string, file: string) => (isAbsolute(file) ? file : join(dir, file));

/**
 * Decodes a config file's text, reads the root's files relative to `dir` with `read`, and checks
 * that they hold PEM. Every schema problem is reported at once.
 */
const readServerConfig = <ReadError>(input: {
  readonly dir: string;
  readonly read: (file: string) => Effect.Effect<string, ReadError>;
  readonly source: string;
  readonly text: string;
}) =>
  Effect.gen(function* readConfig() {
    const invalid = (message: string) =>
      new ServerConfigError({
        message: `${input.source} is not a valid server config: ${message}`,
      });
    const file = yield* Schema.decodeUnknownEffect(ServerConfigFileJson)(input.text, {
      errors: 'all',
    }).pipe(Effect.mapError((schemaError) => invalid(schemaError.message)));
    /** Never echoes the file's content: the key is secret. */
    const readCa = (field: keyof typeof pemMarkers) => {
      const path = caFile(input.dir, file.ca[field]);
      return input.read(path).pipe(
        Effect.mapError(() => invalid(`cannot read ca.${field} at ${path}`)),
        Effect.filterOrFail(
          (text) => pemMarkers[field].test(text),
          () =>
            invalid(
              `ca.${field} at ${path} holds no PEM ${field === 'cert' ? 'certificate' : 'private key'}`,
            ),
        ),
      );
    };
    const ca = { cert: yield* readCa('cert'), key: Redacted.make(yield* readCa('key')) };
    const config: ServerConfig = { ...file, ca };
    return config;
  });

export {
  AllowList,
  providerIds,
  ServerConfigFileJson,
  caFile,
  readServerConfig,
  serverConfigFileName,
};
export type { ProviderId, ServerConfig, ServerConfigFile };
