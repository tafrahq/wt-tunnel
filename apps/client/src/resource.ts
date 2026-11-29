import type { Effect } from 'effect';

import type { WtTunnelConfig } from './config.ts';
import type { WtTunnelError } from './errors.ts';
import type { WorktreeState } from './state.ts';
import type { Worktree } from './worktree.ts';

interface ProvisionContext {
  readonly config: WtTunnelConfig;
  readonly worktree: Worktree;
}

type Step = (
  context: ProvisionContext,
  state: WorktreeState,
) => Effect.Effect<WorktreeState, WtTunnelError>;

/**
 * Each resource is found again by a deterministic name, never only by what state remembers, so a
 * rerun after a crash or a lost state file converges.
 */
interface Resource {
  readonly ensure: Step;
  readonly name: string;
  readonly remove: Step;
}

export type { ProvisionContext, Resource };
