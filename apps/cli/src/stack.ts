// fallow-ignore-file coverage-gaps -- Alchemy imports it in its own process during plan and deploy; no test runs the stack against Fly or Cloudflare, and alchemy.test.ts checks that its Alchemy modules load
import {
  DNS,
  providers as cloudflareProviders,
  state as cloudflareState,
} from '@alchemy.run/cloudflare';
import { App, IpAssignment, Secret, providers as flyProviders } from '@alchemy.run/fly';
import { tunnelPort } from '@tafrahq/wt-tunnel-contract';
import { Stack } from 'alchemy';
import type { Output } from 'alchemy';
import { map as mapOutput } from 'alchemy/Output';
import { localState } from 'alchemy/State';
import { Effect, Layer, Redacted, Schema } from 'effect';

import {
  DeploymentJson,
  cloudflareStateOptions,
  deploymentEnv,
  placeHosts,
  serverFilesEnv,
} from './deployment.ts';
import type { DnsZone, PlacedHost } from './deployment.ts';
import { ServerMachine, serverMachineProvider } from './server-machine.ts';
import { UploadsJson, machineFileOf, serverArgs } from './uploads.ts';

/*
 * The alchemy process imports this file; wt-tunnel puts the checked deployment and the server
 * folder's files in its environment. The stack name and the state store must be known when the
 * module loads.
 */
const deployment = await Effect.runPromise(
  Schema.decodeUnknownEffect(DeploymentJson)(process.env[deploymentEnv]),
);
const uploads = await Effect.runPromise(
  Schema.decodeUnknownEffect(UploadsJson)(process.env[serverFilesEnv]),
);

/** Raw TCP on every port: Caddy and frps terminate TLS themselves, with the deployment's CA. */
const tcpPassthrough = (port: number) => ({
  autostop: 'off' as const,
  internalPort: port,
  ports: [{ port }],
  protocol: 'tcp',
});

const httpsPort = 443;
const httpPort = 80;
const publicPorts = [httpsPort, httpPort, tunnelPort];

interface Ips {
  readonly ipv4: Output<string>;
  readonly ipv6: Output<string>;
}

type ZoneByProvider = { readonly [Zone in DnsZone as Zone['provider']]: Zone };
type Provider = keyof ZoneByProvider;
/** A host whose zone belongs to the provider `Name`. */
type HostIn<Name extends Provider> = PlacedHost & { readonly zone: ZoneByProvider[Name] };

const cloudflareRecords = (host: HostIn<'cloudflare'>, { ipv4, ipv6 }: Ips) =>
  Effect.all(
    (['A', 'AAAA'] as const).map((type) =>
      DNS.Record(`${host.id}-${type}`, {
        content: type === 'A' ? ipv4 : ipv6,
        name: host.name,
        // Unproxied, also for a sign-in host that an earlier version put behind Cloudflare.
        proxied: false,
        ttl: '1',
        type,
        zoneId: host.zone.zoneId,
      }),
    ),
  );

type CloudflareRecords = ReturnType<typeof cloudflareRecords>;

/**
 * How each DNS provider creates a host's A and AAAA records in its zone. The error and services
 * types are the union of every provider's; a provider besides Cloudflare adds its own to them.
 */
const recordCreators: {
  readonly [Name in Provider]: (
    host: HostIn<Name>,
    ips: Ips,
  ) => Effect.Effect<unknown, Effect.Error<CloudflareRecords>, Effect.Services<CloudflareRecords>>;
} = {
  cloudflare: cloudflareRecords,
  manual: () => Effect.void,
};

const createRecords = <Name extends Provider>(provider: Name, host: HostIn<Name>, ips: Ips) =>
  recordCreators[provider](host, ips);

/** Fly's providers, with the server Machine's in place of Alchemy's Machine provider. */
const flyWithServerMachine = serverMachineProvider().pipe(Layer.provideMerge(flyProviders()));

const stack = Stack(
  deployment.stack,
  {
    /*
     * Cloudflare's providers are always present, even with only manual zones and local state: the
     * stack's type needs them, and they read no credentials until a Cloudflare resource is planned.
     */
    providers: Layer.mergeAll(flyWithServerMachine, cloudflareProviders()),
    state:
      deployment.state === 'local'
        ? localState()
        : cloudflareState(cloudflareStateOptions(deployment.state)),
  },
  Effect.gen(function* server() {
    const { fly } = deployment;
    const app = yield* App('App', { name: fly.app, orgSlug: fly.org });
    const ipv4 = yield* IpAssignment('IPv4', { app, region: fly.region, type: 'v4' });
    const ipv6 = yield* IpAssignment('IPv6', { app, region: fly.region, type: 'v6' });
    // One secret per file, so Fly writes each file from it and its content never shows in the Machine config.
    const files = yield* Effect.all(
      uploads.map((upload) => {
        const file = machineFileOf(upload.name);
        return Secret(file.secretName, {
          app,
          name: file.secretName,
          value: Redacted.make(upload.base64),
        }).pipe(Effect.map((secret) => ({ file, secret })));
      }),
    );
    yield* ServerMachine('Server', {
      app,
      /*
       * Fly hands secrets to a Machine only when it starts or updates. Each digest changes with its
       * file's content, so a change to any file rolls the Machine.
       */
      env: Object.fromEntries(
        files.map(({ file, secret }) => [
          `${file.secretName}_DIGEST`,
          mapOutput(secret.digest, (digest) => digest ?? ''),
        ]),
      ),
      files: files.map(({ file }) => file),
      guest: { cpuKind: 'shared', cpus: 1, memoryMb: fly.memoryMb },
      image: deployment.image,
      // Appended to the image's `wt-tunnel-server start` entrypoint, as Docker's CMD would be.
      init: { cmd: serverArgs },
      region: fly.region,
      restart: { policy: 'always' },
      services: publicPorts.map((port) => tcpPassthrough(port)),
    });
    const ips = { ipv4: ipv4.ip, ipv6: ipv6.ip };
    yield* Effect.all(
      placeHosts(deployment).placed.map((host) => createRecords(host.zone.provider, host, ips)),
    );
    return { app: app.appName, ipv4: ipv4.ip, ipv6: ipv6.ip, tunnelHost: deployment.tunnelHost };
  }),
);

export default stack;
