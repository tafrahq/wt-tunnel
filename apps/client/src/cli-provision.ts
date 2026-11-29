import { Console, Effect } from 'effect';

import { envLines, prepareStateDir, urls } from './cli-workspace.ts';
import { serverEndpoint } from './frpc-config.ts';
import { frpcLaunch } from './provision-frpc.ts';
import { ensureAll } from './provision.ts';
import type { ProvisionContext } from './resource.ts';
import { writeState } from './state.ts';
import type { WorktreeState } from './state.ts';

const printSummary = (context: ProvisionContext, state: WorktreeState) =>
  Effect.gen(function* printUrlsAndPorts() {
    const { config, worktree } = context;
    yield* Console.log(`\nWorktree ${state.worktree}, frpc to ${serverEndpoint(config.server)}`);
    yield* Effect.all(
      urls(context, state).map(({ url, port }) =>
        Console.log(`  ${url}  →  http://127.0.0.1:${port}`),
      ),
    );
    yield* Console.log(`\nStart your dev servers with these ports (also in ${worktree.envFile}):`);
    const lines = yield* envLines(worktree);
    yield* Effect.all(lines.map((line) => Console.log(`  ${line}`)));
  });

/** Checks for the token and frpc before anything of the worktree is created. */
const provisionUp = (context: ProvisionContext, initial: WorktreeState) =>
  Effect.gen(function* checkProvisionPrint() {
    yield* frpcLaunch;
    yield* prepareStateDir(context.worktree);
    yield* writeState(context.worktree.stateFile, initial);
    yield* printSummary(context, yield* ensureAll(context, initial));
  });

export { provisionUp };
