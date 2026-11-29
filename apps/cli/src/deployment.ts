import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Schema } from 'effect';

const FlyName = Schema.String.check(Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u));
const FlyRegion = Schema.String.check(Schema.isPattern(/^[a-z]{3}$/u));
const minMemoryMb = 256;
const MemoryMb = Schema.Int.check(Schema.isGreaterThanOrEqualTo(minMemoryMb));
const ImageRef = Schema.String.check(Schema.isPattern(/^[^\s]+$/u));
/** The names Alchemy accepts for a stack or a stage. */
const AlchemyName = Schema.String.check(Schema.isPattern(/^[a-z0-9]+(?:[-_a-z0-9]+)*$/iu));
const CloudflareId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u));

/** A zone whose records Alchemy creates in Cloudflare. A record needs only the zone ID. */
const CloudflareZone = Schema.Struct({
  provider: Schema.Literal('cloudflare'),
  zone: Hostname,
  zoneId: CloudflareId,
});

/** A zone whose records the user creates by hand; `wt-tunnel outputs` lists them. */
const ManualZone = Schema.Struct({ provider: Schema.Literal('manual'), zone: Hostname });

const DnsZone = Schema.Union([CloudflareZone, ManualZone]);
type DnsZone = typeof DnsZone.Type;
type DnsProvider = DnsZone['provider'];

/** Every zone the record names sit in. Each record goes in the most specific one. */
const Dns = Schema.NonEmptyArray(DnsZone);

/**
 * Alchemy's Cloudflare credentials come from the environment and need an account ID even where the
 * API calls need only a zone ID. One token serves every Cloudflare zone and the state store.
 */
const cloudflareEnv = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] as const;

interface DnsProviderInfo {
  /** Who creates the records, for `outputs`; `undefined` when the user does. */
  readonly creator: string | undefined;
  /** The secrets the stack needs to create the records. */
  readonly env: readonly string[];
}

const dnsProviders: Readonly<Record<DnsProvider, DnsProviderInfo>> = {
  cloudflare: { creator: 'Cloudflare', env: cloudflareEnv },
  manual: { creator: undefined, env: [] },
};

/**
 * A named Alchemy state store, whose Worker is `alchemy-state-store-<name>`. A Worker name holds at
 * most 63 lowercase letters, digits and dashes, and the prefix takes 20.
 */
const StateStoreName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,41}[a-z0-9])?$/u),
);

/**
 * Where Alchemy keeps what it created: a state store Worker in a Cloudflare account, or `.alchemy/`
 * next to the config. The Worker is the account's default `alchemy-state-store`, which every
 * Alchemy project in the account shares, or `alchemy-state-store-<name>` with a `name`. Its URL is
 * that Worker's on the account's workers.dev subdomain.
 */
const StateStore = Schema.Union([
  Schema.Literal('local'),
  Schema.Struct({
    accountId: CloudflareId,
    name: Schema.optionalKey(StateStoreName),
    provider: Schema.Literal('cloudflare'),
  }),
]);
type StateStore = typeof StateStore.Type;

/** The options of Alchemy's Cloudflare state for a Cloudflare store: its name, if it has one. */
const cloudflareStateOptions = ({
  name,
}: Exclude<StateStore, 'local'>): { readonly name?: string } =>
  name === undefined ? {} : { name };

/** The secrets the state store needs. The CLI sets CLOUDFLARE_ACCOUNT_ID from `state.accountId`. */
const stateEnv = (state: StateStore): readonly string[] => (state === 'local' ? [] : cloudflareEnv);

/** Everything the stack needs except the secrets, with every default filled in. */
const Deployment = Schema.Struct({
  authHost: Hostname,
  dns: Dns,
  domains: Schema.NonEmptyArray(Hostname),
  fly: Schema.Struct({ app: FlyName, memoryMb: MemoryMb, org: FlyName, region: FlyRegion }),
  image: ImageRef,
  stack: AlchemyName,
  stage: AlchemyName,
  state: StateStore,
  tunnelHost: Hostname,
});
type Deployment = typeof Deployment.Type;

const DeploymentJson = Schema.fromJsonString(Deployment);

/** How the CLI hands the deployment and the server folder's files to the alchemy process. */
const deploymentEnv = 'WT_TUNNEL_INFRA_DEPLOYMENT';
const serverFilesEnv = 'WT_TUNNEL_INFRA_SERVER_FILES';

interface DnsHost {
  /** The prefix of the A and AAAA records' logical IDs in the stack. */
  readonly id: string;
  readonly name: string;
}

/**
 * Every record resolves straight to the Machine, never through a proxy: frpc speaks raw TCP to port
 * 7000, and Caddy ends TLS for the dev hosts and the sign-in host itself.
 */
const dnsHosts = (
  deployment: Pick<Deployment, 'authHost' | 'domains' | 'tunnelHost'>,
): readonly DnsHost[] => [
  ...deployment.domains.map((domain) => ({ id: `Wildcard-${domain}`, name: `*.${domain}` })),
  { id: 'TunnelHost', name: deployment.tunnelHost },
  { id: 'AuthHost', name: deployment.authHost },
];

interface PlacedHost extends DnsHost {
  readonly zone: DnsZone;
}

/** The most specific zone `name` sits in: the longest one equal to it or a suffix of it. */
const zoneOf = (name: string, dns: readonly DnsZone[]) =>
  dns
    .filter(({ zone }) => name === zone || name.endsWith(`.${zone}`))
    .toSorted((left, right) => right.zone.length - left.zone.length)
    .at(0);

/** Each record name with the zone it goes in, and the names no zone covers. */
const placeHosts = (
  deployment: Pick<Deployment, 'authHost' | 'dns' | 'domains' | 'tunnelHost'>,
) => {
  const placed: PlacedHost[] = [];
  const uncovered: string[] = [];
  for (const host of dnsHosts(deployment)) {
    const zone = zoneOf(host.name, deployment.dns);
    if (zone === undefined) {
      uncovered.push(host.name);
    } else {
      placed.push({ ...host, zone });
    }
  }
  return { placed, uncovered };
};

/** Zones `dns` lists more than once, whatever their provider. */
const repeatedZones = (dns: readonly DnsZone[]): readonly string[] => {
  const zones = dns.map(({ zone }) => zone);
  return [...new Set(zones.filter((zone, index) => zones.indexOf(zone) !== index))].map(
    (zone) => `dns lists the zone ${zone} more than once`,
  );
};

/** The record names no zone in `dns` covers, as a problem, or nothing. */
const uncoveredNames = (
  deployment: Pick<Deployment, 'authHost' | 'dns' | 'domains' | 'tunnelHost'>,
): readonly string[] => {
  const { uncovered } = placeHosts(deployment);
  return uncovered.length === 0 ? [] : [`no dns entry's zone covers ${uncovered.join(', ')}`];
};

/** The secrets the DNS providers and the state store need, each once. */
const providerEnv = ({ dns, state }: Pick<Deployment, 'dns' | 'state'>): readonly string[] => [
  ...new Set([...dns.flatMap(({ provider }) => dnsProviders[provider].env), ...stateEnv(state)]),
];

export {
  AlchemyName,
  Dns,
  DeploymentJson,
  FlyName,
  FlyRegion,
  ImageRef,
  MemoryMb,
  StateStore,
  cloudflareStateOptions,
  deploymentEnv,
  dnsProviders,
  placeHosts,
  providerEnv,
  repeatedZones,
  serverFilesEnv,
  uncoveredNames,
};
export type { Deployment, DnsZone, PlacedHost };
