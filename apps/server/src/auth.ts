import type { IncomingMessage, ServerResponse } from 'node:http';

import type { ProviderId, ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { betterAuth } from 'better-auth/minimal';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { genericOAuth } from 'better-auth/plugins/generic-oauth';
import { Option, Redacted, Schema } from 'effect';

import { sessionSeconds } from './session.ts';

interface SignedInUser {
  readonly email: string;
  readonly emailVerified: boolean;
}

/** Cookies Better Auth wants set, whatever the answer. */
interface WithCookies<Value> {
  readonly setCookie: readonly string[];
  readonly value: Value;
}

/** The slice of Better Auth the sign-in host uses. */
interface SignIn {
  /** Serves `/api/auth/*`, including each provider's redirect back to the sign-in host. */
  readonly handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  readonly session: (request: IncomingMessage) => Promise<WithCookies<SignedInUser | undefined>>;
  readonly signOut: (request: IncomingMessage) => Promise<readonly string[]>;
  /** The provider's authorization URL; Better Auth returns to `callbackURL` once signed in. */
  readonly start: (
    request: IncomingMessage,
    sign: { readonly callbackURL: string; readonly provider: ProviderId },
  ) => Promise<WithCookies<string | undefined>>;
}

const SignInStarted = Schema.Struct({ url: Schema.String });

const headersOf = (request: IncomingMessage) => fromNodeHeaders(request.headers);

const client = (provider: {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted;
}) => ({
  clientId: provider.clientId,
  clientSecret: Redacted.value(provider.clientSecret),
});

/**
 * Better Auth's built-in providers. Each reports whether the provider verified the email: Google
 * from its ID token, GitHub from the account's email list, and Microsoft from the
 * `verified_primary_email` or `email_verified` claim, which the app registration must add.
 */
const socialProviders = ({ github, google, microsoft }: ServerConfig['providers']) => ({
  ...(github === undefined ? {} : { github: client(github) }),
  ...(google === undefined
    ? {}
    : { google: { ...client(google), prompt: 'select_account' as const } }),
  ...(microsoft === undefined
    ? {}
    : {
        microsoft: {
          ...client(microsoft),
          prompt: 'select_account' as const,
          tenantId: microsoft.tenantId ?? 'common',
        },
      }),
});

/**
 * A Cloudflare Access OIDC app, as a generic OIDC provider that Better Auth lists with the social
 * ones. Its endpoints follow from the team domain and client ID, so the server fetches no discovery
 * document. The email comes from the userinfo endpoint, over TLS with the access token. Access
 * signs people in through the identity providers the team set up and sends no `email_verified`
 * claim, so the email counts as verified.
 */
const cloudflareAccess = (cloudflare: ServerConfig['providers']['cloudflare']) => {
  if (cloudflare === undefined) {
    return [];
  }
  const base = `https://${cloudflare.teamDomain}/cdn-cgi/access/sso/oidc/${cloudflare.clientId}`;
  return [
    genericOAuth({
      config: [
        {
          ...client(cloudflare),
          authorizationUrl: `${base}/authorization`,
          mapProfileToUser: () => ({ emailVerified: true }),
          pkce: true,
          providerId: 'cloudflare',
          scopes: ['openid', 'email', 'profile'],
          tokenUrl: `${base}/token`,
          userInfoUrl: `${base}/userinfo`,
        },
      ],
    }),
  ];
};

/**
 * Better Auth with no database. These are the defaults Better Auth picks when `database` is absent,
 * spelled out because the server's statelessness depends on them: the session lives in a JWE cookie
 * that Better Auth re-issues before it expires, and OAuth state and the provider account live in
 * cookies. Users land in Better Auth's in-memory adapter, which nothing reads back after sign-in,
 * so a restart loses nothing that matters.
 */
const createBetterAuth = (config: ServerConfig) =>
  betterAuth({
    account: { storeAccountCookie: true, storeStateStrategy: 'cookie' },
    baseURL: `https://${config.authHost}`,
    plugins: cloudflareAccess(config.providers.cloudflare),
    secret: Redacted.value(config.authSecret),
    session: {
      cookieCache: { enabled: true, maxAge: sessionSeconds, refreshCache: true, strategy: 'jwe' },
      expiresIn: sessionSeconds,
    },
    socialProviders: socialProviders(config.providers),
    telemetry: { enabled: false },
  });

const createSignIn = (config: ServerConfig): SignIn => {
  const auth = createBetterAuth(config);
  return {
    handler: toNodeHandler(auth),
    session: async (request) => {
      const { headers, response } = await auth.api.getSession({
        headers: headersOf(request),
        returnHeaders: true,
      });
      return { setCookie: headers.getSetCookie(), value: response?.user ?? undefined };
    },
    signOut: async (request) => {
      const response = await auth.api.signOut({ asResponse: true, headers: headersOf(request) });
      return response.headers.getSetCookie();
    },
    start: async (request, { callbackURL, provider }) => {
      const response = await auth.api.signInSocial({
        asResponse: true,
        body: { callbackURL, provider },
        headers: headersOf(request),
      });
      const started = Schema.decodeUnknownOption(SignInStarted)(await response.json());
      return {
        setCookie: response.headers.getSetCookie(),
        value: started.pipe(
          Option.map(({ url }) => url),
          Option.getOrUndefined,
        ),
      };
    },
  };
};

export { createSignIn };
export type { SignIn };
