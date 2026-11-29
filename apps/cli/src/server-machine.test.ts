import { describe, expect, it } from 'vitest';

import { desiredConfig, drifted } from './server-machine.ts';
import { machineFileOf, serverArgs } from './uploads.ts';

const props: Parameters<typeof desiredConfig>[0] = {
  env: { WT_TUNNEL_FILE_CA_CRT_DIGEST: 'one' },
  files: [machineFileOf('ca.crt'), machineFileOf('wt-tunnel-server.json')],
  guest: { cpuKind: 'shared', cpus: 1, memoryMb: 512 },
  image: 'ghcr.io/tafrahq/wt-tunnel-server:1.2.3',
  init: { cmd: serverArgs },
  restart: { policy: 'always' },
};

const metadata = { 'alchemy.id': 'Server' };

/** A Machine Fly reports running the config the props ask for. */
const running: Parameters<typeof drifted>[0] = { config: desiredConfig(props, metadata) };

describe('the server Machine', () => {
  it('asks Fly for every file from its secret, and appends the config path to the entrypoint', () => {
    const config = desiredConfig(props, metadata);
    expect(config.files).toStrictEqual([
      {
        guest_path: '/etc/wt-tunnel-server/ca.crt',
        mode: 0o444,
        secret_name: 'WT_TUNNEL_FILE_CA_CRT',
      },
      {
        guest_path: '/etc/wt-tunnel-server/wt-tunnel-server.json',
        mode: 0o444,
        secret_name: 'WT_TUNNEL_FILE_WT_TUNNEL_SERVER_JSON',
      },
    ]);
    expect(config.init).toStrictEqual({
      cmd: ['--config', '/etc/wt-tunnel-server/wt-tunnel-server.json'],
    });
  });

  it('updates the Machine when a file, its content digest or its config changes, and only then', () => {
    expect(drifted(running, desiredConfig(props, metadata))).toBe(false);
    const fewerFiles = { ...props, files: props.files.slice(0, 1) };
    expect(drifted(running, desiredConfig(fewerFiles, metadata))).toBe(true);
    const newContent = { ...props, env: { WT_TUNNEL_FILE_CA_CRT_DIGEST: 'two' } };
    expect(drifted(running, desiredConfig(newContent, metadata))).toBe(true);
    const newImage = { ...props, image: 'ghcr.io/tafrahq/wt-tunnel-server:1.2.4' };
    expect(drifted(running, desiredConfig(newImage, metadata))).toBe(true);
  });
});
