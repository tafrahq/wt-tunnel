import type { IncomingMessage } from 'node:http';

import { providerIds } from '@tafrahq/wt-tunnel-contract/server-config';
import type { ProviderId } from '@tafrahq/wt-tunnel-contract/server-config';

import { caPath } from './ca-page.ts';
import { isAllowed } from './config.ts';
import { loginUrl } from './context.ts';
import type { Query, ServiceContext } from './context.ts';
import { parseReturnTarget } from './hosts.ts';
import type { ReturnTarget } from './hosts.ts';
import { escapeHtml, page, redirect, status } from './reply.ts';
import type { Reply } from './reply.ts';

const finishPath = '/login/finish';

/** A sign-in host page, with a link to the certificate page under it. */
const authPage = (
  code: number,
  text: { readonly html: string; readonly title: string },
  setCookie: readonly string[] = [],
) =>
  page(
    code,
    { ...text, footer: `<a href="${caPath}">Trust this deployment's certificate</a>` },
    setCookie,
  );

/** Sends a signed-in, allowed user back to the dev host with a one-time code. */
const finish = async (
  request: IncomingMessage,
  target: ReturnTarget,
  context: ServiceContext,
): Promise<Reply> => {
  const { setCookie, value: user } = await context.signIn.session(request);
  if (user === undefined) {
    return redirect(loginUrl(context, target.url), setCookie);
  }
  if (!isAllowed(context.config.allow, user.email, user.emailVerified)) {
    const html = `${escapeHtml(user.email)} may not open these pages. <a href="/logout">Sign out</a> and try another account.`;
    return authPage(status.forbidden, { html, title: 'Not allowed' }, setCookie);
  }
  const grant = { domain: target.domain, email: user.email, host: target.host, url: target.url };
  const code = context.codes.issue(grant, context.now());
  return redirect(`https://${target.host}/_wt/callback?code=${code}`, setCookie);
};

const providerNames: Readonly<Record<ProviderId, string>> = {
  cloudflare: 'Cloudflare Access',
  github: 'GitHub',
  google: 'Google',
  microsoft: 'Microsoft',
};

/** The configured providers, in the order the sign-in page lists them. */
const configuredProviders = (context: ServiceContext) =>
  providerIds.filter((id) => context.config.providers[id] !== undefined);

/** One link per provider, each back to `/login` with the provider named. */
const chooseProvider = (providers: readonly ProviderId[], target: ReturnTarget) => {
  const rd = encodeURIComponent(target.url);
  const links = providers
    .map(
      (id) => `<a href="/login?rd=${rd}&amp;provider=${id}">Continue with ${providerNames[id]}</a>`,
    )
    .join('<br>');
  return authPage(status.ok, { html: links, title: 'Sign in' });
};

const startSignIn = async (
  request: IncomingMessage,
  {
    context,
    provider,
    target,
  }: {
    readonly context: ServiceContext;
    readonly provider: ProviderId;
    readonly target: ReturnTarget;
  },
): Promise<Reply> => {
  const callbackURL = `https://${context.config.authHost}${finishPath}?rd=${encodeURIComponent(target.url)}`;
  const { setCookie, value: url } = await context.signIn.start(request, { callbackURL, provider });
  return url === undefined
    ? authPage(status.badGateway, {
        html: `${providerNames[provider]} sign-in did not start.`,
        title: 'Sign-in failed',
      })
    : redirect(url, setCookie);
};

/**
 * Skips sign-in when the sign-in host already has a session. Otherwise starts the provider the
 * query names, or the only one configured, or lets the user choose.
 */
const login = async (
  request: IncomingMessage,
  target: ReturnTarget,
  { context, query }: { readonly context: ServiceContext; readonly query: Query },
): Promise<Reply> => {
  const { value: user } = await context.signIn.session(request);
  if (user !== undefined) {
    return finish(request, target, context);
  }
  const providers = configuredProviders(context);
  const provider =
    providers.length === 1 ? providers[0] : providers.find((id) => id === query.provider);
  return provider === undefined
    ? chooseProvider(providers, target)
    : startSignIn(request, { context, provider, target });
};

const signOut = async (request: IncomingMessage, context: ServiceContext): Promise<Reply> => {
  const setCookie = await context.signIn.signOut(request);
  const html = 'Each dev domain keeps its own session until you open its <code>/_wt/logout</code>.';
  return authPage(status.ok, { html, title: 'Signed out' }, setCookie);
};

/** Routes on the sign-in host other than Better Auth's own `/api/auth/*`. */
const signInRoute = (
  request: IncomingMessage,
  path: string,
  { context, query }: { readonly context: ServiceContext; readonly query: Query },
): Promise<Reply> => {
  if (path === '/logout') {
    return signOut(request, context);
  }
  if (path !== '/login' && path !== finishPath) {
    return Promise.resolve(
      authPage(status.notFound, { html: 'Nothing lives here.', title: 'Not found' }),
    );
  }
  const target = parseReturnTarget(query.rd, context.config.domains);
  if (target === undefined) {
    return Promise.resolve(
      authPage(status.badRequest, {
        html: 'The return address is not a dev host.',
        title: 'Bad sign-in link',
      }),
    );
  }
  return path === '/login'
    ? login(request, target, { context, query })
    : finish(request, target, context);
};

export { signInRoute };
