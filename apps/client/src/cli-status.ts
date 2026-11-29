import { Console, Effect } from 'effect';

import { currentWorktreeCommand, urls } from './cli-workspace.ts';
import type { CurrentWorktree } from './cli-workspace.ts';
import { serverEndpoint } from './frpc-config.ts';
import { processStatus } from './processes.ts';

const printStatus = ({ config, worktree, state }: CurrentWorktree) =>
  Effect.gen(function* printEndpointProcessUrls() {
    yield* Console.log(
      `${state.project} ${state.worktree}, frpc to ${serverEndpoint(config.server)}`,
    );
    const frpc = yield* processStatus(worktree.stateDir, 'frpc');
    const pid = frpc._tag === 'stopped' ? '' : ` (pid ${frpc.pid})`;
    yield* Console.log(`  frpc ${frpc._tag}${pid}`);
    yield* Effect.all(
      urls({ config, worktree }, state).map(({ url, port }) =>
        Console.log(`  ${url}  →  :${port}`),
      ),
    );
  });

const status = currentWorktreeCommand(
  'status',
  "Show this worktree's tunnel server, frpc and URLs",
  printStatus,
);

export { status };
