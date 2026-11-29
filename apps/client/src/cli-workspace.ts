import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Effect } from 'effect';
import { Command } from 'effect/cli';

import { loadWorkspace } from './config.ts';
import type { WtTunnelConfig } from './config.ts';
import { WtTunnelError } from './errors.ts';
import { routedApps } from './provision-ports.ts';
import type { ProvisionContext } from './resource.ts';
import { readState } from './state.ts';
import type { WorktreeState } from './state.ts';
import { stateFileOf, worktreeAt } from './worktree.ts';
import type { Worktree } from './worktree.ts';

/** The worktree root containing the current directory, and its config. */
const workspace = Effect.suspend(() => loadWorkspace(process.cwd()));

interface CurrentWorktree {
  readonly config: WtTunnelConfig;
  readonly state: WorktreeState;
  readonly worktree: Worktree;
}

/** The provisioned worktree root containing the current directory; its names come from state. */
const currentWorktree = Effect.gen(function* worktreeOfCwd() {
  const { root, config } = yield* workspace;
  const state = yield* readState(stateFileOf(root));
  if (state === undefined) {
    return yield* new WtTunnelError({
      message: `${root} is not provisioned. Run \`wt-tunnel-client worktree add <project> <worktree>\` first.`,
    });
  }
  const current: CurrentWorktree = {
    config,
    state,
    worktree: worktreeAt(root, state.project, state.worktree),
  };
  return current;
});

/** A command without arguments that acts on the worktree containing the current directory. */
const currentWorktreeCommand = <Failure, Requirements>(
  name: string,
  description: string,
  action: (current: CurrentWorktree) => Effect.Effect<void, Failure, Requirements>,
) =>
  Command.make(name, {}, () =>
    currentWorktree.pipe(Effect.flatMap((current) => action(current))),
  ).pipe(Command.withDescription(description));

const prepareStateDir = (worktree: Worktree) =>
  Effect.promise(async () => {
    await mkdir(worktree.stateDir, { recursive: true });
    // Self-ignoring, so the user's repo needs no .gitignore entry.
    await writeFile(join(worktree.stateDir, '.gitignore'), '*\n');
  });

/** The `NAME=value` lines of the worktree's env file. */
const envLines = (worktree: Worktree) =>
  Effect.promise(() => readFile(worktree.envFile, 'utf8')).pipe(
    Effect.map((text) => text.split('\n').filter(Boolean)),
  );

interface AppUrl {
  readonly port: number;
  readonly url: string;
}

const urls = (context: ProvisionContext, state: WorktreeState) =>
  routedApps(context, state.ports).map(({ hostname, port }): AppUrl => ({
    port,
    url: `https://${hostname}`,
  }));

export { currentWorktree, currentWorktreeCommand, envLines, prepareStateDir, urls, workspace };
export type { CurrentWorktree };
