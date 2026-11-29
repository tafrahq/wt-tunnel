import { Schema } from 'effect';

const dnsName =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/**
 * A lowercase DNS name with at least two labels: the dev domains, the sign-in host and every dev
 * host. The CLI accepts a domain only if the server could serve it.
 */
const Hostname = Schema.String.check(Schema.isPattern(dnsName)).pipe(Schema.brand('Hostname'));
type Hostname = typeof Hostname.Type;

/** The port frps listens on for frpc, and the CLI's default `server.port`. */
const tunnelPort = 7000;

export { Hostname, tunnelPort };
