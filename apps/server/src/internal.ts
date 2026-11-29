import type { IncomingMessage } from 'node:http';

import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Option, Schema } from 'effect';

import type { Query } from './context.ts';
import { domainOf } from './hosts.ts';
import { notFound, status } from './reply.ts';
import type { Reply } from './reply.ts';

const askPath = '/ask';
const newProxyPath = '/frps/new-proxy';
const maxBodyLength = 65_536;

/** Caddy's on-demand TLS check: certificates only for dev hosts and the sign-in host. */
const ask = (query: Query, config: ServerConfig): Reply => {
  const host = query.domain ?? '';
  const served = host === config.authHost || domainOf(host, config.domains) !== undefined;
  return { status: served ? status.ok : status.forbidden };
};

const CustomDomains = Schema.NullOr(Schema.Array(Schema.String));

/** The fields of frps's NewProxy plugin request that decide whether a proxy is allowed. */
const NewProxyContent = Schema.Struct({
  custom_domains: Schema.optionalKey(CustomDomains),
  proxy_type: Schema.String,
  subdomain: Schema.optionalKey(Schema.String),
});

const NewProxyRequest = Schema.fromJsonString(Schema.Struct({ content: NewProxyContent }));

/** Why frps must refuse this proxy, or undefined for an http proxy that serves dev hosts only. */
const contentProblem = (content: typeof NewProxyContent.Type, config: ServerConfig) => {
  const hosts = content.custom_domains ?? [];
  if (content.proxy_type !== 'http') {
    return `only http proxies are allowed, not ${content.proxy_type}`;
  }
  if ((content.subdomain ?? '') !== '' || hosts.length === 0) {
    return 'http proxies must name their dev hosts in customDomains';
  }
  const foreign = hosts.find((host) => domainOf(host, config.domains) === undefined);
  return foreign === undefined ? undefined : `${foreign} is not under a configured domain`;
};

const proxyProblem = (body: string, config: ServerConfig) =>
  Option.match(Schema.decodeUnknownOption(NewProxyRequest)(body), {
    onNone: () => 'unreadable NewProxy request',
    onSome: ({ content }) => contentProblem(content, config),
  });

const readBody = async (request: IncomingMessage) => {
  let body = '';
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > maxBodyLength) {
      throw new Error('request body too large');
    }
  }
  return body;
};

/** Frps server plugin, NewProxy op: frps accepts the proxy only when `reject` is false. */
const newProxy = async (request: IncomingMessage, config: ServerConfig): Promise<Reply> => {
  const problem = proxyProblem(await readBody(request), config);
  const answer = { reject: problem !== undefined, reject_reason: problem ?? '', unchange: true };
  return {
    body: JSON.stringify(answer),
    headers: { 'content-type': 'application/json' },
    status: status.ok,
  };
};

/** Routes for Caddy and frps, which call on the loopback address. */
const internalRoute = (
  request: IncomingMessage,
  path: string,
  { config, query }: { readonly config: ServerConfig; readonly query: Query },
): Promise<Reply> => {
  if (path === askPath) {
    return Promise.resolve(ask(query, config));
  }
  if (path === newProxyPath && request.method === 'POST') {
    return newProxy(request, config);
  }
  return Promise.resolve(notFound);
};

export { askPath, internalRoute, newProxyPath };
