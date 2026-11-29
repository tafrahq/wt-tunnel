import { tunnelPort } from '@tafrahq/wt-tunnel-contract';
import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Redacted } from 'effect';

import { appCookieHeader } from './dev-host.ts';
import { askPath, newProxyPath } from './internal.ts';

const authPort = 4000;
const loopback = '127.0.0.1';
const vhostPort = 8080;
const defaultHttpsPort = 443;

/** The ports the server listens on for the outside world. */
interface Ports {
  readonly http: number;
  readonly https: number;
  readonly tunnel: number;
}

const defaultPorts: Ports = { http: 80, https: defaultHttpsPort, tunnel: tunnelPort };

interface CaddyPaths {
  readonly caCert: string;
  readonly caKey: string;
  readonly storage: string;
}

/** Caddy's global options: no admin API, the ports, the on-demand check and the root as a CA. */
const caddyGlobals = (paths: CaddyPaths, ports: Ports) => `{
	admin off
	http_port ${ports.http}
	https_port ${ports.https}
	persist_config off
	skip_install_trust
	storage file_system ${paths.storage}
	on_demand_tls {
		ask http://${loopback}:${authPort}${askPath}
	}
	pki {
		ca wt {
			name "wt-tunnel"
			root {
				cert ${paths.caCert}
				key ${paths.caKey}
			}
		}
	}
}`;

/**
 * Dev hosts get certificates on demand from an intermediate Caddy signs with the deployment's root.
 * The sign-in host sits outside the root's name constraints, and a device opens it before it trusts
 * the root, so it gets a public certificate from Let's Encrypt over ACME. Caddy keeps no state
 * across restarts, so it requests a new one at each start; if ACME fails, as on a machine the
 * internet cannot reach, it falls back to its own internal CA.
 */
const renderCaddyfile = (
  config: ServerConfig,
  paths: CaddyPaths,
  ports: Ports,
) => `${caddyGlobals(paths, ports)}

https://${config.authHost} {
	tls {
		issuer acme
		issuer internal
	}
	reverse_proxy ${loopback}:${authPort}
}

https:// {
	tls {
		on_demand
		issuer internal {
			ca wt
		}
	}
	handle /_wt/* {
		reverse_proxy ${loopback}:${authPort}
	}
	handle {
		forward_auth ${loopback}:${authPort} {
			uri /_wt/verify
			copy_headers ${appCookieHeader}>Cookie
		}
		reverse_proxy ${loopback}:${vhostPort}
	}
}

http:// {
	redir https://{host}${ports.https === defaultHttpsPort ? '' : `:${ports.https}`}{uri} permanent
}
`;

/** JSON string escapes are valid TOML basic-string escapes. */
const tomlString = (value: string) => JSON.stringify(value);

/**
 * `proxyBindAddr` is the address frps binds its vhost listener on, so the vhost port is reachable
 * only through Caddy. The plugin lets the auth service refuse every proxy that is not an http proxy
 * for a dev host.
 */
const renderFrpsToml = (config: ServerConfig, ports: Ports) => `bindAddr = "::"
bindPort = ${ports.tunnel}
proxyBindAddr = ${tomlString(loopback)}
vhostHTTPPort = ${vhostPort}
auth.method = "token"
auth.token = ${tomlString(Redacted.value(config.tunnelToken))}
transport.tls.force = true
log.to = "console"
log.disablePrintColor = true

[[httpPlugins]]
name = "wt-tunnel"
addr = ${tomlString(`${loopback}:${authPort}`)}
path = ${tomlString(newProxyPath)}
ops = ["NewProxy"]
`;

export { authPort, defaultPorts, loopback, renderCaddyfile, renderFrpsToml };
export type { Ports };
