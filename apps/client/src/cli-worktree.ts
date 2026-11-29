import { rm } from 'node:fs/promises';

import { Console, Effect } from 'effect';
import { Argument, Command } from 'effect/cli';

import { provisionUp } from './cli-provision.ts';
import { currentWorktree, workspace } from './cli-workspace.ts';
import { removeAll, worktreeResources } from './provision.ts';
import { startingState } from './state.ts';
import { parseProjectName, parseWorktreeName, worktreeAt } from './worktree.ts';

const add = Command.make(
  'add',
  {
    project: Argument.String('project').pipe(
      Argument.withDescription(
        'Project name, a DNS label. The tunnel server knows the worktree as <project>.<worktree>.',
      ),
    ),
    worktree: Argument.String('worktree').pipe(
      Argument.withDescription(
        'Worktree name, a DNS label. URLs are https://<app>.<worktree>.<domain>.',
      ),
    ),
  },
  (input) =>
    Effect.gen(function* addWorktree() {
      const { root, config } = yield* workspace;
      const project = yield* parseProjectName(input.project);
      const name = yield* parseWorktreeName(input.worktree);
      const worktree = worktreeAt(root, project, name);
      const state = yield* startingState(worktree, config.domain);
      return yield* provisionUp({ config, worktree }, state);
    }),
).pipe(
  Command.withDescription(
    'Give the directory holding wt-tunnel.json (the worktree root) its private URLs',
  ),
);

const remove = Command.make('remove', {}, () =>
  Effect.gen(function* removeWorktree() {
    const { config, state, worktree } = yield* currentWorktree;
    yield* removeAll({ config, worktree }, state);
    const removed = worktreeResources.map((resource) => resource.name);
    yield* Effect.promise(() => rm(worktree.stateDir, { force: true, recursive: true }));
    yield* Console.log(
      `Removed ${state.project} ${state.worktree}: its ${removed.join(', ')} and ${worktree.stateDir} are gone.`,
    );
  }),
).pipe(
  Command.withDescription(
    "Stop this worktree's frpc, release its ports and delete its .wt-tunnel directory",
  ),
);

const worktreeCommand = Command.make('worktree').pipe(
  Command.withDescription('Provision and remove worktree roots'),
  Command.withSubcommands([add, remove]),
);

export { worktreeCommand };
