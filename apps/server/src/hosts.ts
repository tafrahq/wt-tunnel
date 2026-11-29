import type { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Brand } from 'effect';

const trustedHostname = Brand.nominal<Hostname>();

/** Strips the port and lowercases, as browsers send Host case-insensitively. */
const hostWithoutPort = (host: string) => host.replace(/:\d+$/u, '').toLowerCase();

/**
 * The configured domain that serves `host`: the host equals it or ends with `.<domain>`. The
 * longest match wins, so `a.dev.x.com` belongs to `dev.x.com` even when `x.com` is configured too.
 */
const domainOf = (host: string, domains: readonly Hostname[]): Hostname | undefined => {
  const name = hostWithoutPort(host);
  let match: Hostname | undefined = undefined;
  for (const domain of domains) {
    const covers = name === domain || name.endsWith(`.${domain}`);
    if (covers && (match === undefined || domain.length > match.length)) {
      match = domain;
    }
  }
  return match;
};

interface ReturnTarget {
  readonly domain: Hostname;
  readonly host: Hostname;
  readonly url: string;
}

/**
 * Validates a sign-in return URL (`rd`): https on the default port, no credentials, and a host
 * under a configured domain. Anything else could turn the sign-in host into an open redirect.
 */
const parseReturnTarget = (
  rd: string | undefined,
  domains: readonly Hostname[],
): ReturnTarget | undefined => {
  const url = rd !== undefined && URL.canParse(rd) ? new URL(rd) : undefined;
  const plain =
    url?.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '';
  const domain = plain ? domainOf(url.hostname, domains) : undefined;
  return plain && domain !== undefined
    ? { domain, host: trustedHostname(url.hostname), url: url.href }
    : undefined;
};

export { domainOf, hostWithoutPort, parseReturnTarget };
export type { ReturnTarget };
