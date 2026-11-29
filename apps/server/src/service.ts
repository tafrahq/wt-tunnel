import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import type { Hostname } from '@tafrahq/wt-tunnel-contract';

import { caRoute } from './ca-page.ts';
import type { Query, ServiceContext } from './context.ts';
import { devHostRoute } from './dev-host.ts';
import { domainOf, hostWithoutPort } from './hosts.ts';
import { internalRoute } from './internal.ts';
import { authPort, loopback } from './render.ts';
import { header, notFound, sendReply, status } from './reply.ts';
import type { Reply } from './reply.ts';
import { signInRoute } from './sign-in.ts';

const betterAuthPrefix = '/api/auth/';

/**
 * Who a request is for, from its Host: the sign-in host, a dev host (with the domain that covers
 * it), or Caddy and frps calling on the loopback address.
 */
type Site =
  | { readonly _tag: 'auth' }
  | { readonly _tag: 'dev'; readonly domain: Hostname }
  | { readonly _tag: 'internal' };

const siteOf = (request: IncomingMessage, context: ServiceContext): Site | undefined => {
  const host = header(request, 'host') ?? '';
  if (host === `${loopback}:${authPort}`) {
    return { _tag: 'internal' };
  }
  if (hostWithoutPort(host) === context.config.authHost) {
    return { _tag: 'auth' };
  }
  const domain = domainOf(host, context.config.domains);
  return domain === undefined ? undefined : { _tag: 'dev', domain };
};

/** The sign-in host: the public certificate routes, then sign-in. */
const authRoute = (
  request: IncomingMessage,
  path: string,
  auth: { readonly context: ServiceContext; readonly query: Query },
): Promise<Reply> => {
  const ca = caRoute(request, path, auth.context.rootCa);
  return ca === undefined ? signInRoute(request, path, auth) : Promise.resolve(ca);
};

const route = (request: IncomingMessage, context: ServiceContext): Promise<Reply> => {
  const site = siteOf(request, context);
  const url = new URL(request.url ?? '/', 'http://localhost');
  const query = Object.fromEntries(url.searchParams);
  if (site === undefined) {
    return Promise.resolve(notFound);
  }
  if (site._tag === 'internal') {
    return internalRoute(request, url.pathname, { config: context.config, query });
  }
  if (site._tag === 'auth') {
    return authRoute(request, url.pathname, { context, query });
  }
  return Promise.resolve(
    devHostRoute(request, url.pathname, { context, domain: site.domain, query }),
  );
};

const respond = async (
  request: IncomingMessage,
  response: ServerResponse,
  context: ServiceContext,
) => {
  try {
    sendReply(response, await route(request, context));
  } catch (error) {
    console.error(`auth: ${request.method} ${request.url}: ${String(error)}`);
    sendReply(response, { status: status.serverError });
  }
};

/** The auth service: the sign-in host, dev-host `/_wt/*`, and the checks Caddy and frps call. */
const createAuthService = (context: ServiceContext): Server =>
  createServer((request, response) => {
    const toBetterAuth =
      siteOf(request, context)?._tag === 'auth' && (request.url ?? '').startsWith(betterAuthPrefix);
    void (toBetterAuth
      ? context.signIn.handler(request, response)
      : respond(request, response, context));
  });

export { createAuthService };
