import { tunnelPort } from '@tafrahq/wt-tunnel-contract';
import { Effect, Redacted } from 'effect';

import type { ServerConfig } from './config.ts';
import { WtTunnelError } from './errors.ts';
import type { RoutedApp } from './provision-ports.ts';
import type { Worktree } from './worktree.ts';

const tokenEnv = 'WT_TUNNEL_SERVER_TOKEN';

/** `host:port` of frps, with an IPv6 address in brackets as in a URL. */
const serverEndpoint = (server: ServerConfig) => {
  const host = server.host.includes(':') ? `[${server.host}]` : server.host;
  return `${host}:${server.port ?? tunnelPort}`;
};

/** JSON's string escapes are valid in TOML basic strings. */
const tomlString = (value: string) => JSON.stringify(value);

const proxyLines = ({ app, hostname, port }: RoutedApp) => [
  '',
  '[[proxies]]',
  `name = ${tomlString(app)}`,
  'type = "http"',
  'localIP = "127.0.0.1"',
  `localPort = ${port}`,
  `customDomains = [${tomlString(hostname)}]`,
];

/**
 * The config of a worktree's frpc. The token is a frp template that frpc fills in from its
 * environment when it reads the file, so the token is never written down.
 */
const renderFrpcConfig = (
  server: ServerConfig,
  worktree: Pick<Worktree, 'name' | 'project'>,
  apps: readonly RoutedApp[],
) =>
  [
    '# Written by wt-tunnel-client up.',
    `serverAddr = ${tomlString(server.host)}`,
    `serverPort = ${server.port ?? tunnelPort}`,
    // The server names each proxy `<user>.<name>`. DNS labels hold no dot, so no two apps share one.
    `user = ${tomlString(`${worktree.project}.${worktree.name}`)}`,
    'loginFailExit = true',
    'auth.method = "token"',
    `auth.token = "{{ .Envs.${tokenEnv} }}"`,
    'transport.tls.enable = true',
    'log.to = "console"',
    'log.disablePrintColor = true',
    ...apps.flatMap((app) => proxyLines(app)),
    '',
  ].join('\n');

const serverToken = Effect.suspend(() => {
  const token = process.env[tokenEnv];
  return token === undefined || token === ''
    ? Effect.fail(
        new WtTunnelError({
          message: `Set ${tokenEnv} to the tunnel server's token (tunnelToken in its config).`,
        }),
      )
    : Effect.succeed(Redacted.make(token));
});

/** The environment that hands the token to frpc. */
const tokenEnvironment = (token: Redacted.Redacted) => ({ [tokenEnv]: Redacted.value(token) });

export { renderFrpcConfig, serverEndpoint, serverToken, tokenEnvironment };
