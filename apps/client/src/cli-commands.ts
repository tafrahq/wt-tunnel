import { Console, Effect } from 'effect';

import { provisionUp } from './cli-provision.ts';
import { status } from './cli-status.ts';
import { currentWorktreeCommand, envLines } from './cli-workspace.ts';
import { WtTunnelError } from './errors.ts';
import { pathExists } from './files.ts';
import { stopProcess } from './processes.ts';

const up = currentWorktreeCommand(
  'up',
  'Provision and start this worktree (for example after a reboot)',
  ({ config, state, worktree }) => provisionUp({ config, worktree }, state),
);

const down = currentWorktreeCommand(
  'down',
  "Stop this worktree's frpc, keep its ports",
  ({ worktree }) =>
    stopProcess(worktree.stateDir, 'frpc').pipe(
      Effect.andThen(Console.log('Stopped frpc. Run wt-tunnel-client up to start again.')),
    ),
);

const env = currentWorktreeCommand(
  'env',
  'Print shell exports for the allocated ports: eval "$(wt-tunnel-client env)"',
  ({ worktree }) =>
    Effect.gen(function* printExports() {
      if (!(yield* Effect.promise(() => pathExists(worktree.envFile)))) {
        yield* new WtTunnelError({ message: 'No ports allocated yet. Run wt-tunnel-client up.' });
      }
      const lines = yield* envLines(worktree);
      yield* Effect.all(lines.map((line) => Console.log(`export ${line}`)));
    }),
);

const worktreeCommands = [up, down, status, env] as const;

export { worktreeCommands };
