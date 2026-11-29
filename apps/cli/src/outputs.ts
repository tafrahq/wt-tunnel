import { Effect, Schema } from 'effect';

import { dnsProviders, placeHosts } from './deployment.ts';
import type { Deployment, PlacedHost } from './deployment.ts';
import { InfraError } from './errors.ts';

/** What the stack returns, as Alchemy stores it. */
const StackOutput = Schema.Struct({
  app: Schema.String,
  ipv4: Schema.String,
  ipv6: Schema.String,
  tunnelHost: Schema.String,
});
type StackOutput = typeof StackOutput.Type;

const decodeStackOutput = (text: string) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(StackOutput))(text).pipe(
    Effect.mapError(
      () =>
        new InfraError({
          message: 'no stack outputs found; has this deployment been deployed yet?',
        }),
    ),
  );

const recordLines = (hosts: readonly PlacedHost[], output: StackOutput) =>
  hosts.flatMap((host) =>
    (
      [
        ['A', output.ipv4],
        ['AAAA', output.ipv6],
      ] as const
    ).map(([type, content]) => `  ${host.name} ${type} ${content}`),
  );

/** Who creates each zone's records: a provider, or the user, who gets the records to create. */
const dnsReport = (deployment: Deployment, output: StackOutput): readonly string[] => {
  const { placed } = placeHosts(deployment);
  return deployment.dns.flatMap((entry) => {
    const hosts = placed.filter((host) => host.zone.zone === entry.zone);
    const { creator } = dnsProviders[entry.provider];
    if (hosts.length === 0) {
      return [];
    }
    return creator === undefined
      ? ['', `Create these DNS records in ${entry.zone}:`, ...recordLines(hosts, output)]
      : [
          '',
          `${creator} manages the DNS records in ${entry.zone}: ${hosts.map((host) => host.name).join(', ')}`,
        ];
  });
};

const outputsReport = (deployment: Deployment, output: StackOutput) =>
  [
    `Fly app      ${output.app}`,
    `IPv4         ${output.ipv4}`,
    `IPv6         ${output.ipv6}`,
    `Tunnel host  ${output.tunnelHost}  (server.host in each wt-tunnel.json)`,
    `CA page      https://${deployment.authHost}/ca  (open it on each device to trust the root)`,
    ...dnsReport(deployment, output),
  ].join('\n');

export { decodeStackOutput, outputsReport };
