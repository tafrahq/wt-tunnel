import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { tmpDir } from '../test/fixtures.ts';
import { loadWorkspace } from './config.ts';
import { readState } from './state.ts';
import { parseProjectName, parseWorktreeName } from './worktree.ts';

const config = JSON.stringify({
  apps: { app: { portEnv: 'APP_PORT' } },
  domain: 'dev.example.test',
  server: { host: 'wt-tunnel.example.test' },
});

const scratch = tmpDir('wt-root-');

describe('finding the worktree root', () => {
  it.effect('uses the nearest directory holding wt-tunnel.json', () =>
    Effect.gen(function* nestedCheckouts() {
      const main = yield* scratch;
      const worktree = join(main, '.worktrees', 'feat-x');
      yield* Effect.promise(async () => {
        await mkdir(join(worktree, 'src', 'deep'), { recursive: true });
        await writeFile(join(main, 'wt-tunnel.json'), config);
        await writeFile(join(worktree, 'wt-tunnel.json'), config);
      });

      expect((yield* loadWorkspace(join(worktree, 'src', 'deep'))).root).toBe(worktree);
      expect((yield* loadWorkspace(join(main, '.worktrees'))).root).toBe(main);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('fails when no directory above has wt-tunnel.json', () =>
    Effect.gen(function* noConfig() {
      const error = yield* Effect.flip(loadWorkspace(yield* scratch));
      expect(error.message).toContain('No wt-tunnel.json in');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe('names and state', () => {
  it.effect('rejects names that are not DNS labels instead of rewriting them', () =>
    Effect.gen(function* badNames() {
      for (const name of ['Feat-X', 'feat_x', '-feat', 'feat-', 'a'.repeat(64), '']) {
        const error = yield* Effect.flip(parseWorktreeName(name));
        expect(error.message).toContain('not a valid worktree name');
      }
      expect(yield* parseProjectName('myproject-2')).toBe('myproject-2');
      expect((yield* Effect.flip(parseProjectName('My.Repo'))).message).toContain('project name');
    }),
  );

  it.effect('reports a state file from an older version as such', () =>
    Effect.gen(function* oldState() {
      const file = join(yield* scratch, 'state.json');
      yield* Effect.promise(() =>
        writeFile(
          file,
          JSON.stringify({ domain: 'dev.example.test', ports: {}, version: 3, worktree: 'feat-x' }),
        ),
      );
      const error = yield* Effect.flip(readState(file));
      expect(error.message).toContain('state version 3, this one reads 4');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
