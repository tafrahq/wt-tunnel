import { Command } from 'effect/cli';

import { worktreeCommands } from './cli-commands.ts';
import { worktreeCommand } from './cli-worktree.ts';

const cli = Command.make('wt-tunnel-client').pipe(
  Command.withDescription(
    'Private HTTPS URLs for every git worktree, through your own tunnel server',
  ),
  Command.withSubcommands([worktreeCommand, ...worktreeCommands]),
);

const run = (version: string) => Command.run(cli, { version });

export { run };
