// fallow-ignore-file coverage-gaps -- ServerMachine and serverMachineProvider run only in the Alchemy stack (stack.ts), against Fly's API; server-machine.test.ts tests desiredConfig and drifted, which they use
import { deploymentPolicy } from '@alchemy.run/fly/Deployment';
import { MachineProvider } from '@alchemy.run/fly/Machine';
import type { Machine, MachineProps } from '@alchemy.run/fly/Machine';
import { createFlyResourceName, sanitizeFlyAppName } from '@alchemy.run/fly/Metadata';
import type { Providers } from '@alchemy.run/fly/Providers';
import { reconcileReplicas, sameServices, toFlyService } from '@alchemy.run/fly/replicas';
import type { ReconcileReplicasInput } from '@alchemy.run/fly/replicas';
import { deepEqual } from 'alchemy/Diff';
import { Provider, effect as providerLayer } from 'alchemy/Provider';
import { Resource } from 'alchemy/Resource';
import { Effect } from 'effect';

type FlyMachine = Parameters<ReconcileReplicasInput['configDrifted']>[0];
type FlyMachineConfig = ReturnType<ReconcileReplicasInput['buildConfig']>;

/** A file Fly writes into the Machine at boot, from the base64 value of an app secret. */
interface MachineFile {
  readonly guestPath: string;
  readonly mode: number;
  readonly secretName: string;
}

/** What Alchemy's Machine assumes for what its props leave out. */
const alchemyDefaults = {
  memoryMb: 256,
  region: 'iad',
  restart: { max_retries: 10, policy: 'on-failure' },
} as const;

type ServerMachineProps = Extract<MachineProps, { readonly image: string }> & {
  readonly files: readonly MachineFile[];
};

type ServerMachine = Resource<
  'Fly.Machine',
  ServerMachineProps,
  Machine['Attributes'],
  never,
  Providers
>;

/**
 * Alchemy's Fly.Machine with `files`, which Alchemy's own Machine lacks. It keeps the Fly.Machine
 * type, so the state of a Machine deployed before carries over and an update changes it in place.
 * Its provider takes Alchemy's for this stack, because a provider registered on its own wins over
 * one in a collection. Read, diff, list and delete are Alchemy's; only reconcile differs: it sends
 * the files and treats a change to them as drift.
 */
const ServerMachine = Resource<ServerMachine>('Fly.Machine');

const flyFiles = (files: readonly MachineFile[]) =>
  files.map((file) => ({
    guest_path: file.guestPath,
    mode: file.mode,
    secret_name: file.secretName,
  }));

const fileKey = (file: { guest_path?: string; mode?: number; secret_name?: string }) =>
  `${file.guest_path ?? ''}:${String(file.mode ?? '')}:${file.secret_name ?? ''}`;

const sameFiles = (observed: FlyMachineConfig['files'], desired: FlyMachineConfig['files']) =>
  deepEqual(
    (observed ?? []).map((file) => fileKey(file)).toSorted(),
    (desired ?? []).map((file) => fileKey(file)).toSorted(),
  );

const appNameOf = (app: unknown) =>
  typeof app === 'object' && app !== null && 'appName' in app && typeof app.appName === 'string'
    ? app.appName
    : undefined;

/** The Machine config for one replica, the way Alchemy's Machine builds it, plus the files. */
const desiredConfig = (
  props: Pick<
    ServerMachineProps,
    'env' | 'files' | 'guest' | 'image' | 'init' | 'metadata' | 'restart' | 'services'
  >,
  metadata: Record<string, string>,
): FlyMachineConfig => ({
  ...(props.env === undefined ? {} : { env: props.env }),
  files: flyFiles(props.files),
  guest: {
    cpu_kind: props.guest?.cpuKind ?? 'shared',
    cpus: props.guest?.cpus ?? 1,
    memory_mb: props.guest?.memoryMb ?? alchemyDefaults.memoryMb,
  },
  image: props.image,
  ...(props.init?.cmd === undefined ? {} : { init: { cmd: props.init.cmd } }),
  metadata: { ...props.metadata, ...metadata },
  ...(props.restart?.policy === undefined ? {} : { restart: { policy: props.restart.policy } }),
  ...(props.services === undefined ? {} : { services: props.services.map(toFlyService) }),
});

/** The repository and tag of an image reference, as Fly reports them in `image_ref`. */
const imageParts = (image: string) => {
  const colon = image.lastIndexOf(':');
  return colon > image.lastIndexOf('/')
    ? { repository: image.slice(0, colon), tag: image.slice(colon + 1) }
    : { repository: image, tag: 'latest' };
};

/** Fly may report the image resolved to a digest; Alchemy then compares the repository and tag. */
const sameImage = (machine: FlyMachine, image: string) => {
  const { repository, tag } = imageParts(image);
  const observed = machine.image_ref?.repository ?? '';
  return (
    machine.config?.image === image ||
    (machine.image_ref?.tag === tag &&
      (observed === repository || observed.endsWith(`/${repository}`)))
  );
};

/** Drops the keys whose value is null or undefined. */
const compact = (record: object | null | undefined): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record ?? {}).filter(([, value]) => value !== null && value !== undefined),
  );

const guestOf = (guest: FlyMachineConfig['guest']) => ({
  cpu_kind: guest?.cpu_kind,
  cpus: guest?.cpus,
  memory_mb: guest?.memory_mb,
});

const restartOf = (restart: FlyMachineConfig['restart']) => ({
  ...alchemyDefaults.restart,
  ...compact(restart),
});

/**
 * Whether the running Machine differs from the props, as Alchemy's Machine judges it, or in its
 * files.
 */
const drifted = (machine: FlyMachine, desired: FlyMachineConfig) => {
  const config = machine.config ?? {};
  const same = [
    sameImage(machine, desired.image ?? ''),
    deepEqual(guestOf(config.guest), guestOf(desired.guest)),
    deepEqual(compact(config.env), desired.env ?? {}),
    sameServices(config.services, desired.services),
    deepEqual(restartOf(config.restart), restartOf(desired.restart)),
    deepEqual(config.init ?? {}, desired.init ?? {}, { stripNullish: true }),
    sameFiles(config.files, desired.files),
    Object.entries(desired.metadata ?? {}).every(
      ([key, value]) => config.metadata?.[key] === value,
    ),
  ];
  return same.includes(false);
};

/** The Machine's name: the props', else the one it has, else one Alchemy makes up. */
const baseNameOf = (
  id: string,
  name: string | undefined,
  output: Machine['Attributes'] | undefined,
) =>
  name === undefined
    ? Effect.succeed(output?.baseName ?? output?.name).pipe(
        Effect.flatMap((existing) =>
          existing === undefined ? createFlyResourceName(id) : Effect.succeed(existing),
        ),
      )
    : Effect.succeed(sanitizeFlyAppName(name));

const reconcile = Effect.fn(function* reconcileServerMachine({
  fqn,
  id,
  instanceId,
  news,
  output,
}: {
  readonly fqn: string;
  readonly id: string;
  readonly instanceId: string;
  readonly news: ServerMachineProps;
  readonly output: Machine['Attributes'] | undefined;
}) {
  const set = yield* reconcileReplicas({
    appName: appNameOf(news.app) ?? output?.appName ?? '',
    baseName: yield* baseNameOf(id, news.name, output),
    buildConfig: ({ metadata }) => desiredConfig(news, metadata),
    configDrifted: (machine, { metadata }) => drifted(machine, desiredConfig(news, metadata)),
    count: 1,
    disks: [],
    fqn,
    id,
    outputMachineIds: output?.machineIds ?? [],
    policy: yield* deploymentPolicy(news.deploy, news.shutdown),
    regions: [news.region ?? alchemyDefaults.region],
    resourceInstanceId: instanceId,
    type: 'Fly.Machine',
  });
  const { regions: _regions, services: _services, ...attributes } = set;
  return attributes;
});

/** Alchemy's own Machine provider, whose read, diff, list and delete this one keeps. */
const alchemyMachineProvider = Effect.gen(function* alchemyMachine() {
  return yield* Provider<Machine>('Fly.Machine');
}).pipe(Effect.provide(MachineProvider()));

const serverMachineProvider = () =>
  providerLayer(
    ServerMachine,
    Effect.gen(function* serverMachine() {
      const alchemy = yield* alchemyMachineProvider;
      const missing = Effect.die("Alchemy's Fly.Machine provider lacks an operation");
      return {
        delete: (input: Parameters<typeof alchemy.delete>[0]) => alchemy.delete(input),
        diff: (input: Parameters<NonNullable<typeof alchemy.diff>>[0]) =>
          alchemy.diff === undefined ? missing : alchemy.diff(input),
        list: () => (alchemy.list === undefined ? missing : alchemy.list()),
        read: (input: Parameters<NonNullable<typeof alchemy.read>>[0]) =>
          alchemy.read === undefined ? missing : alchemy.read(input),
        reconcile,
        ...(alchemy.stables === undefined ? {} : { stables: alchemy.stables }),
      };
    }),
  );

export { ServerMachine, desiredConfig, drifted, serverMachineProvider };
