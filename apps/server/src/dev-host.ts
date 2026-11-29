import type { IncomingMessage } from 'node:http';

import type { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Redacted } from 'effect';

import { isAllowed } from './config.ts';
import { loginUrl } from './context.ts';
import type { Query, ServiceContext } from './context.ts';
import { hostWithoutPort } from './hosts.ts';
import { header, notFound, page, redirect, status } from './reply.ts';
import type { Reply } from './reply.ts';
import {
  cookiesWithoutSession,
  mintSession,
  sessionClearCookie,
  sessionCookieValues,
  sessionSetCookie,
  verifySession,
} from './session.ts';

/** A request to `/_wt/*` on a dev host, with the configured domain that covers the host. */
interface DevRequest {
  readonly context: ServiceContext;
  readonly domain: Hostname;
  readonly query: Query;
}

/** Forward-auth sends the original method; a browser loading a page gets a redirect, not a 401. */
const isNavigation = (request: IncomingMessage) =>
  (header(request, 'x-forwarded-method') ?? request.method) === 'GET' &&
  (header(request, 'sec-fetch-mode') === 'navigate' ||
    (header(request, 'accept') ?? '').includes('text/html'));

/** The URL the browser asked for, rebuilt from what Caddy's forward_auth sends. */
const originalUrl = (request: IncomingMessage) => {
  const host = header(request, 'x-forwarded-host') ?? header(request, 'host') ?? '';
  return `https://${hostWithoutPort(host)}${header(request, 'x-forwarded-uri') ?? '/'}`;
};

/** Allow-list changes take effect on the next request, not when old cookies expire. */
const signedIn = (request: IncomingMessage, { context, domain }: DevRequest) => {
  const { config } = context;
  const key = { domain, secret: Redacted.value(config.authSecret) };
  return sessionCookieValues(header(request, 'cookie')).some((value) => {
    const email = verifySession(key, value, context.now());
    return email !== undefined && isAllowed(config.allow, email, true);
  });
};

/**
 * Caddy copies this header of a successful check over the request's Cookie, and drops Cookie when
 * the header is absent. So the app never sees `wt_session`, which is valid on every host of the dev
 * domain and would let whoever runs one app act as its visitors on every other.
 */
const appCookieHeader = 'x-wt-app-cookie';

const verify = (request: IncomingMessage, dev: DevRequest): Reply => {
  if (signedIn(request, dev)) {
    const cookies = cookiesWithoutSession(header(request, 'cookie'));
    return { headers: cookies === '' ? {} : { [appCookieHeader]: cookies }, status: status.ok };
  }
  return isNavigation(request)
    ? redirect(loginUrl(dev.context, originalUrl(request)))
    : { body: 'sign-in required\n', status: status.unauthorized };
};

const exchangeCode = (request: IncomingMessage, { context, query }: DevRequest): Reply => {
  const grant = context.codes.redeem(query.code ?? '', context.now());
  if (grant === undefined || grant.host !== hostWithoutPort(header(request, 'host') ?? '')) {
    return page(status.badRequest, {
      html: 'Open the page again to sign in.',
      title: 'Sign-in link expired',
    });
  }
  const key = { domain: grant.domain, secret: Redacted.value(context.config.authSecret) };
  const value = mintSession(key, grant.email, context.now());
  return redirect(grant.url, [sessionSetCookie(value, grant.domain)]);
};

/** Also ends the sign-in host's session, or the next visit would sign straight back in. */
const logout = ({ context, domain }: DevRequest): Reply =>
  redirect(`https://${context.config.authHost}/logout`, [sessionClearCookie(domain)]);

const devHostRoute = (request: IncomingMessage, path: string, dev: DevRequest): Reply => {
  switch (path) {
    case '/_wt/verify': {
      return verify(request, dev);
    }
    case '/_wt/callback': {
      return exchangeCode(request, dev);
    }
    case '/_wt/logout': {
      return logout(dev);
    }
    default: {
      return notFound;
    }
  }
};

export { appCookieHeader, devHostRoute };
