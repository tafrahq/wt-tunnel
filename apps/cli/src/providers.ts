import { providerIds } from '@tafrahq/wt-tunnel-contract/server-config';
import type { ProviderId } from '@tafrahq/wt-tunnel-contract/server-config';
import { Console, Effect } from 'effect';
import type { Prompt } from 'effect/cli';

import { InfraError } from './errors.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** One field of a provider's config, and the variable a new server folder takes it from. */
interface Field {
  readonly key: 'clientId' | 'clientSecret' | 'teamDomain' | 'tenantId';
  readonly optional?: true;
  readonly secret?: true;
  readonly variable: string;
}

interface ProviderSpec {
  readonly fields: readonly Field[];
  /** How to create the OAuth client, given its redirect URI. */
  readonly steps: (redirectUri: string) => string;
}

const clientFields = (prefix: string): readonly Field[] => [
  { key: 'clientId', variable: `${prefix}_CLIENT_ID` },
  { key: 'clientSecret', secret: true, variable: `${prefix}_CLIENT_SECRET` },
];

const specs: Readonly<Record<ProviderId, ProviderSpec>> = {
  cloudflare: {
    fields: [
      ...clientFields('CLOUDFLARE_ACCESS'),
      { key: 'teamDomain', variable: 'CLOUDFLARE_ACCESS_TEAM_DOMAIN' },
    ],
    steps: (uri) =>
      `Cloudflare Access: in Zero Trust, under Access, Applications, add a SaaS application with OIDC, and the redirect URL ${uri}. CLOUDFLARE_ACCESS_TEAM_DOMAIN is your team domain, such as acme.cloudflareaccess.com.`,
  },
  github: {
    fields: clientFields('GITHUB'),
    steps: (uri) =>
      `GitHub: under Settings, Developer settings, OAuth Apps, register an app with the authorization callback URL ${uri}.`,
  },
  google: {
    fields: clientFields('GOOGLE'),
    steps: (uri) =>
      `Google: in the Google Cloud console (APIs and Services, Credentials), create an OAuth client ID of type Web application with the authorized redirect URI ${uri}.`,
  },
  microsoft: {
    fields: [
      ...clientFields('MICROSOFT'),
      { key: 'tenantId', optional: true, variable: 'MICROSOFT_TENANT_ID' },
    ],
    steps: (uri) =>
      `Microsoft: in the Microsoft Entra admin center, under App registrations, register an app with the Web redirect URI ${uri}, add a client secret, and under Token configuration add the optional ID token claim verified_primary_email. MICROSOFT_TENANT_ID limits sign-in to one tenant (default: common, any account).`,
  },
};

const isSet = (env: Env, name: string) => (env[name] ?? '') !== '';

const callbackUri = (authHost: string | undefined, id: ProviderId) =>
  `https://${authHost ?? '<authHost>'}/api/auth/callback/${id}`;

/** How to create each provider's OAuth client, one line each. */
const providerSteps = (authHost?: string, ids: readonly ProviderId[] = providerIds) =>
  ids
    .map((id) => {
      const variables = specs[id].fields.map(({ variable }) => variable).join(', ');
      return `${specs[id].steps(callbackUri(authHost, id))} Variables: ${variables}.`;
    })
    .join('\n');

/** The providers whose client ID is in the environment. */
const providersInEnv = (env: Env) =>
  providerIds.filter((id) => isSet(env, specs[id].fields[0]?.variable ?? ''));

/** The required variables of the providers in the environment that are not set. */
const missingProviderVariables = (env: Env) => {
  const chosen = providersInEnv(env);
  return chosen.length === 0
    ? [
        'the client ID and secret of at least one sign-in provider (such as GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)',
      ]
    : chosen.flatMap((id) =>
        specs[id].fields
          .filter((field) => field.optional !== true && !isSet(env, field.variable))
          .map(({ variable }) => variable),
      );
};

interface ProviderAsk {
  readonly line: (message: string) => Effect.Effect<string, InfraError, Prompt.Environment>;
  readonly secret: (message: string) => Effect.Effect<string, InfraError, Prompt.Environment>;
}

/** Which providers to set up: those in the environment, else the user's choice. */
const chooseProviders = (env: Env, ask: ProviderAsk['line']) =>
  Effect.gen(function* choose() {
    const inEnv = providersInEnv(env);
    if (inEnv.length > 0) {
      return inEnv;
    }
    const answer = yield* ask(`Sign-in providers (any of ${providerIds.join(' ')}):`);
    const chosen = providerIds.filter((id) => answer.split(/[\s,]+/u).includes(id));
    return chosen.length > 0
      ? chosen
      : yield* new InfraError({ message: `name at least one of ${providerIds.join(', ')}` });
  });

/**
 * One provider's fields, each from its variable, else asked for; an optional one only from its
 * variable.
 */
const providerEntry = (env: Env, ask: ProviderAsk, id: ProviderId) =>
  Effect.gen(function* entry() {
    const values: Record<string, string> = {};
    for (const field of specs[id].fields) {
      if (isSet(env, field.variable)) {
        values[field.key] = env[field.variable] ?? '';
      } else if (field.optional !== true) {
        values[field.key] = yield* (field.secret === true ? ask.secret : ask.line)(
          `${field.variable}:`,
        );
      }
    }
    const result: readonly [ProviderId, Readonly<Record<string, string>>] = [id, values];
    return result;
  });

/**
 * The `providers` of a new server config: each field from its variable, else asked for, after the
 * steps to create the client. An optional field comes only from its variable.
 */
const gatherProviders = (env: Env, ask: ProviderAsk, authHost: string) =>
  Effect.gen(function* gather() {
    const ids = yield* chooseProviders(env, ask.line);
    const missing = ids.filter((id) =>
      specs[id].fields.some((field) => field.optional !== true && !isSet(env, field.variable)),
    );
    if (missing.length > 0) {
      yield* Console.log(providerSteps(authHost, missing));
    }
    return Object.fromEntries(yield* Effect.all(ids.map((id) => providerEntry(env, ask, id))));
  });

export { gatherProviders, missingProviderVariables, providerSteps };
export type { Env, ProviderAsk };
