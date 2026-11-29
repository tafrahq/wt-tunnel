import { Console, Effect } from 'effect';

import { frpc } from './provision-frpc.ts';
import { ports } from './provision-ports.ts';
import type { ProvisionContext, Resource } from './resource.ts';
import { writeState } from './state.ts';
import type { WorktreeState } from './state.ts';

/** What a worktree is made of, in creation order. */
const worktreeResources: readonly Resource[] = [ports, frpc];

interface Pass {
  readonly verb: 'ensure' | 'remove';
  readonly order: readonly Resource[];
}

/** Applies one step per resource, saving the state after each so a crash loses no progress. */
const applyPass = (context: ProvisionContext, initial: WorktreeState, pass: Pass) =>
  Effect.gen(function* stepThroughResources() {
    let state = initial;
    for (const resource of pass.order) {
      yield* Console.log(`  ${pass.verb} ${resource.name}`);
      state = yield* resource[pass.verb](context, state);
      yield* writeState(context.worktree.stateFile, state);
    }
    return state;
  });

const ensureAll = (
  context: ProvisionContext,
  initial: WorktreeState,
  list: readonly Resource[] = worktreeResources,
) => applyPass(context, initial, { order: list, verb: 'ensure' });

const removeAll = (
  context: ProvisionContext,
  initial: WorktreeState,
  list: readonly Resource[] = worktreeResources,
) => applyPass(context, initial, { order: list.toReversed(), verb: 'remove' });

export { ensureAll, removeAll, worktreeResources };
