import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { scopedTempDir } from '@tafrahq/wt-tunnel-contract/temp-dir';
import { Effect } from 'effect';

import { decodeConfig } from '../src/config.ts';
import type { ProvisionContext } from '../src/resource.ts';
import { initialState } from '../src/state.ts';
import { parseProjectName, parseWorktreeName, worktreeAt } from '../src/worktree.ts';

/** A fresh directory, deleted when the test's scope closes. */
const tmpDir = (prefix: string) => scopedTempDir(process.env.TMPDIR ?? '/var/tmp', prefix);

/**
 * A worktree with this name, of project `myproject` on dev.example.test served by
 * wt-tunnel.example.test, in a fresh temporary directory. The config is decoded the way
 * wt-tunnel.json is.
 */
const provisionContext = (name: string, apps: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* freshWorktree() {
    const config = yield* decodeConfig(
      JSON.stringify({
        apps,
        domain: 'dev.example.test',
        server: { host: 'wt-tunnel.example.test' },
      }),
      'wt-tunnel.json',
    );
    const worktree = worktreeAt(
      yield* tmpDir('wt-tunnel-test-'),
      yield* parseProjectName('myproject'),
      yield* parseWorktreeName(name),
    );
    yield* Effect.promise(() => mkdir(worktree.stateDir));
    return { config, worktree } satisfies ProvisionContext;
  });

const emptyState = ({ config, worktree }: ProvisionContext) =>
  initialState(worktree.project, worktree.name, config.domain);

/** Runs an effect against the real file system. */
const withNode = Effect.provide(NodeServices.layer);

/** Points port reservations at a fresh directory, so tests never see each other's claims. */
const freshReservations = tmpDir('wt-tunnel-ports-').pipe(
  Effect.tap((dir) =>
    Effect.sync(() => {
      process.env.WT_TUNNEL_STATE_DIR = dir;
    }),
  ),
);

const frpcToken = 'token-that-must-not-leak';

/**
 * Stands in for frpc: refuses to run without the token in its environment, logs each proxy's answer
 * the way frpc does (refusing the `refuse` proxy), then idles. It runs detached like the real frpc,
 * so it exits on its own once the test's scoped directory is gone, or after two minutes if the run
 * was killed before cleanup.
 */
const fakeFrpc = (dir: string, refuse = '') =>
  Effect.promise(async () => {
    const file = join(dir, 'fake-frpc');
    await writeFile(
      file,
      [
        '#!/bin/sh',
        `[ "$WT_TUNNEL_SERVER_TOKEN" = "${frpcToken}" ] || exit 3`,
        `for name in $(sed -n 's/^name = "\\(.*\\)"$/\\1/p' "$2"); do`,
        `  if [ "$name" = "${refuse}" ]; then echo "[W] [run] [$name] start error: router config conflict"`,
        '  else echo "[I] [run] [$name] start proxy success"; fi',
        'done',
        'idle=0',
        'while [ -d "$(dirname "$0")" ] && [ "$idle" -lt 120 ]; do sleep 1; idle=$((idle + 1)); done',
        '',
      ].join('\n'),
    );
    await chmod(file, 0o755);
    return file;
  });

export { emptyState, fakeFrpc, freshReservations, frpcToken, provisionContext, tmpDir, withNode };
