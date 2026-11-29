import { describe, expect, it } from '@effect/vitest';
import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Effect, Redacted, Schema } from 'effect';

import { testConfig } from '../test/fixtures.ts';
import { appHost, forwarded, now, service, serviceWith } from '../test/service.ts';
import { mintSession } from './session.ts';

const devDomain = Hostname.make('dev.example.test');
const devKey = { domain: devDomain, secret: Redacted.value(testConfig.authSecret) };

describe('the ask endpoint', () => {
  it.effect('allows dev hosts and the sign-in host, nothing else', () =>
    Effect.gen(function* ask() {
      const { send } = yield* service;
      const statusOf = (host: string) =>
        send('127.0.0.1:4000', `/ask?domain=${host}`).pipe(
          Effect.map(({ status }: { readonly status: number }) => status),
        );
      expect(yield* statusOf(appHost)).toBe(200);
      expect(yield* statusOf('dev.example.test')).toBe(200);
      expect(yield* statusOf('wt-auth.example.test')).toBe(200);
      expect(yield* statusOf('evil.com')).toBe(403);
      expect(yield* statusOf('xdev.example.test')).toBe(403);
    }).pipe(Effect.scoped),
  );

  it.effect('is not reachable through a public host', () =>
    Effect.gen(function* askPublic() {
      const { send } = yield* service;
      expect((yield* send('wt-auth.example.test', `/ask?domain=${appHost}`)).status).toBe(404);
      expect((yield* send(appHost, `/ask?domain=${appHost}`)).status).toBe(404);
    }).pipe(Effect.scoped),
  );
});

describe('/_wt/verify when signed out', () => {
  it.effect('redirects a signed-out navigation to the sign-in host with the original URL', () =>
    Effect.gen(function* navigate() {
      const { send } = yield* service;
      const reply = yield* send(
        appHost,
        '/_wt/verify',
        forwarded('GET', '/page?x=1', { accept: 'text/html,*/*' }),
      );
      expect(reply.status).toBe(302);
      expect(reply.headers.location).toBe(
        `https://wt-auth.example.test/login?rd=${encodeURIComponent(`https://${appHost}/page?x=1`)}`,
      );
      const fetchNavigate = yield* send(
        appHost,
        '/_wt/verify',
        forwarded('GET', '/', { 'sec-fetch-mode': 'navigate' }),
      );
      expect(fetchNavigate.status).toBe(302);
    }).pipe(Effect.scoped),
  );

  it.effect('answers other signed-out requests with 401', () =>
    Effect.gen(function* xhr() {
      const { send } = yield* service;
      const json = yield* send(
        appHost,
        '/_wt/verify',
        forwarded('GET', '/api', { accept: 'application/json' }),
      );
      const post = yield* send(
        appHost,
        '/_wt/verify',
        forwarded('POST', '/form', { accept: 'text/html' }),
      );
      expect([json.status, post.status]).toStrictEqual([401, 401]);
    }).pipe(Effect.scoped),
  );
});

describe('/_wt/verify with a cookie', () => {
  it.effect('passes a valid cookie for an allowed email, and only on its dev domain', () =>
    Effect.gen(function* signedIn() {
      const { send } = yield* service;
      const cookie = `wt_session=${mintSession(devKey, 'someone@example.com', now)}`;
      const ok = yield* send(appHost, '/_wt/verify', forwarded('GET', '/api', { cookie }));
      const elsewhere = yield* send(
        'app.other.example.test',
        '/_wt/verify',
        forwarded('GET', '/api', { cookie }),
      );
      expect([ok.status, elsewhere.status]).toStrictEqual([200, 401]);
    }).pipe(Effect.scoped),
  );

  it.effect("hands the app the visitor's cookies without wt_session", () =>
    Effect.gen(function* appCookies() {
      const { send } = yield* service;
      const session = `wt_session=${mintSession(devKey, 'someone@example.com', now)}`;
      const withOthers = yield* send(
        appHost,
        '/_wt/verify',
        forwarded('GET', '/', { cookie: `theme=dark; ${session}; sid=abc` }),
      );
      const alone = yield* send(appHost, '/_wt/verify', forwarded('GET', '/', { cookie: session }));
      expect(withOthers.headers['x-wt-app-cookie']).toBe('theme=dark; sid=abc');
      expect(alone.status).toBe(200);
      expect(alone.headers['x-wt-app-cookie']).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a valid cookie whose email is no longer allowed', () =>
    Effect.gen(function* revoked() {
      const { send } = yield* service;
      const cookie = `wt_session=${mintSession(devKey, 'gone@example.com', now)}`;
      expect((yield* send(appHost, '/_wt/verify', forwarded('GET', '/', { cookie }))).status).toBe(
        401,
      );
    }).pipe(Effect.scoped),
  );
});

describe('/_wt/callback', () => {
  const grant = {
    domain: devDomain,
    email: 'someone@example.com',
    host: Hostname.make(appHost),
    url: `https://${appHost}/page?x=1`,
  };

  it.effect('exchanges a code for the dev-domain cookie and returns to rd, once', () =>
    Effect.gen(function* exchange() {
      const { codes, send } = yield* service;
      const code = codes.issue(grant, now);
      const reply = yield* send(appHost, `/_wt/callback?code=${code}`);
      expect(reply.status).toBe(302);
      expect(reply.headers.location).toBe(grant.url);
      const value = mintSession(devKey, 'someone@example.com', now);
      expect(reply.headers['set-cookie']).toStrictEqual([
        `wt_session=${value}; Max-Age=604800; Domain=dev.example.test; Path=/; HttpOnly; Secure; SameSite=Lax`,
      ]);
      expect((yield* send(appHost, `/_wt/callback?code=${code}`)).status).toBe(400);
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a code on a host other than the one it was issued for', () =>
    Effect.gen(function* wrongHost() {
      const { codes, send } = yield* service;
      const code = codes.issue(grant, now);
      const reply = yield* send('api.feat-x.dev.example.test', `/_wt/callback?code=${code}`);
      expect(reply.status).toBe(400);
      expect(reply.headers['set-cookie']).toBeUndefined();
    }).pipe(Effect.scoped),
  );
});

describe('/login', () => {
  it.effect('starts Google sign-in with the sign-in host callback', () =>
    Effect.gen(function* login() {
      const { send } = yield* service;
      const reply = yield* send(
        'wt-auth.example.test',
        `/login?rd=${encodeURIComponent(`https://${appHost}/`)}`,
      );
      expect(reply.status).toBe(302);
      const location = new URL(String(reply.headers.location));
      expect(location.host).toBe('accounts.google.com');
      expect(location.searchParams.get('redirect_uri')).toBe(
        'https://wt-auth.example.test/api/auth/callback/google',
      );
      expect(String(reply.headers['set-cookie'])).toContain('oauth_state=');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a return URL outside the dev domains', () =>
    Effect.gen(function* evil() {
      const { send } = yield* service;
      const reply = yield* send('wt-auth.example.test', '/login?rd=https%3A%2F%2Fevil.com%2F');
      expect(reply.status).toBe(400);
      expect(reply.headers.location).toBeUndefined();
    }).pipe(Effect.scoped),
  );
});

const rd = encodeURIComponent(`https://${appHost}/`);
const github = { clientId: 'gh-id', clientSecret: Redacted.make('gh-secret') };
const withGithub = serviceWith({ ...testConfig, providers: { ...testConfig.providers, github } });

describe('/login with several providers', () => {
  it.effect('lets the visitor choose, also after naming one that is not set', () =>
    Effect.gen(function* choose() {
      const { send } = yield* withGithub;
      const chooser = yield* send('wt-auth.example.test', `/login?rd=${rd}`);
      const unknown = yield* send('wt-auth.example.test', `/login?rd=${rd}&provider=microsoft`);
      expect([chooser.status, unknown.status]).toStrictEqual([200, 200]);
      expect(chooser.body).toContain(`href="/login?rd=${rd}&amp;provider=google"`);
      expect(chooser.body).toContain(`href="/login?rd=${rd}&amp;provider=github"`);
    }).pipe(Effect.scoped),
  );

  it.effect('starts the provider the visitor chose', () =>
    Effect.gen(function* chosen() {
      const { send } = yield* withGithub;
      const started = yield* send('wt-auth.example.test', `/login?rd=${rd}&provider=github`);
      const location = new URL(String(started.headers.location));
      expect(location.host).toBe('github.com');
      expect(location.searchParams.get('redirect_uri')).toBe(
        'https://wt-auth.example.test/api/auth/callback/github',
      );
    }).pipe(Effect.scoped),
  );

  it.effect('starts Cloudflare Access sign-in at the team domain', () =>
    Effect.gen(function* cloudflare() {
      const access = {
        clientId: 'cf-id',
        clientSecret: Redacted.make('cf-secret'),
        teamDomain: Hostname.make('acme.cloudflareaccess.com'),
      };
      const { send } = yield* serviceWith({ ...testConfig, providers: { cloudflare: access } });
      const reply = yield* send('wt-auth.example.test', `/login?rd=${rd}`);
      const location = new URL(String(reply.headers.location));
      expect(`${location.origin}${location.pathname}`).toBe(
        'https://acme.cloudflareaccess.com/cdn-cgi/access/sso/oidc/cf-id/authorization',
      );
      expect(location.searchParams.get('redirect_uri')).toBe(
        'https://wt-auth.example.test/api/auth/callback/cloudflare',
      );
    }).pipe(Effect.scoped),
  );
});

const PluginAnswer = Schema.fromJsonString(
  Schema.Struct({ reject: Schema.Boolean, reject_reason: Schema.String }),
);

const askPlugin = (content: object) =>
  Effect.gen(function* newProxy() {
    const { send } = yield* service;
    const reply = yield* send('127.0.0.1:4000', '/frps/new-proxy', {
      body: JSON.stringify({ content, op: 'NewProxy', version: '0.1.0' }),
      method: 'POST',
    });
    return yield* Schema.decodeUnknownEffect(PluginAnswer)(reply.body);
  }).pipe(Effect.scoped);

describe('the frps NewProxy check', () => {
  it.effect('accepts an http proxy for dev hosts', () =>
    Effect.gen(function* accepted() {
      const reply = yield* askPlugin({ custom_domains: [appHost], proxy_type: 'http' });
      expect(reply.reject).toBe(false);
    }),
  );

  it.effect('rejects tcp proxies, subdomains and foreign hosts', () =>
    Effect.gen(function* rejected() {
      const tcp = yield* askPlugin({ proxy_type: 'tcp', remote_port: 6000 });
      const subdomain = yield* askPlugin({ proxy_type: 'http', subdomain: 'x' });
      const foreign = yield* askPlugin({
        custom_domains: [appHost, 'app.evil.com'],
        proxy_type: 'http',
      });
      expect([tcp.reject, subdomain.reject, foreign.reject]).toStrictEqual([true, true, true]);
      expect(foreign.reject_reason).toContain('app.evil.com');
    }),
  );
});
