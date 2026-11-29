import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { scopedTempDir } from '@tafrahq/wt-tunnel-contract/temp-dir';
import { Effect, Redacted } from 'effect';

import type { Binaries } from './binaries.ts';
import { renderCaddyfile, renderFrpsToml } from './render.ts';
import type { Ports } from './render.ts';

/**
 * Writes the Caddyfile, frps.toml and the CA into a fresh private directory, deleted with the scope
 * so no copy of the CA key outlives the server.
 */
const writeRuntimeFiles = (config: ServerConfig, ports: Ports) =>
  scopedTempDir(tmpdir(), 'wt-tunnel-server-').pipe(
    Effect.tap((dir) =>
      Effect.promise(async () => {
        const paths = {
          caCert: join(dir, 'ca.crt'),
          caKey: join(dir, 'ca.key'),
          storage: join(dir, 'caddy'),
        };
        await mkdir(paths.storage, { mode: 0o700 });
        await writeFile(paths.caCert, config.ca.cert);
        await writeFile(paths.caKey, Redacted.value(config.ca.key), { mode: 0o600 });
        await writeFile(join(dir, 'Caddyfile'), renderCaddyfile(config, paths, ports));
        await writeFile(join(dir, 'frps.toml'), renderFrpsToml(config, ports), { mode: 0o600 });
      }),
    ),
  );

const childSpecs = (dir: string, binaries: Binaries) => {
  // Caddy keeps its local CA and autosave under XDG dirs; keep them in the runtime dir.
  const env = { XDG_CONFIG_HOME: dir, XDG_DATA_HOME: dir };
  return [
    {
      args: ['run', '--adapter', 'caddyfile', '--config', join(dir, 'Caddyfile')],
      command: binaries.caddy,
      env,
      name: 'caddy',
    },
    { args: ['-c', join(dir, 'frps.toml')], command: binaries.frps, env, name: 'frps' },
  ];
};

export { childSpecs, writeRuntimeFiles };
