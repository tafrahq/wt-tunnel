import { join } from 'node:path';

import { Effect, Schema } from 'effect';

import { ProjectName, WorktreeName } from './domain.ts';
import { WtTunnelError } from './errors.ts';

/** The directory being served (the worktree root) and the names it was provisioned under. */
interface Worktree {
  readonly dir: string;
  readonly envFile: string;
  readonly frpcConfigFile: string;
  readonly name: WorktreeName;
  readonly project: ProjectName;
  readonly stateDir: string;
  readonly stateFile: string;
}

const stateDirOf = (root: string) => join(root, '.wt-tunnel');

const stateFileOf = (root: string) => join(stateDirOf(root), 'state.json');

const invalidName = (kind: string, value: string) =>
  new WtTunnelError({
    message: `"${value}" is not a valid ${kind} name. Use lowercase letters, digits and interior hyphens, at most 63 characters (a DNS label).`,
  });

const parseProjectName = (value: string) =>
  Schema.decodeUnknownEffect(ProjectName)(value).pipe(
    Effect.mapError(() => invalidName('project', value)),
  );

const parseWorktreeName = (value: string) =>
  Schema.decodeUnknownEffect(WorktreeName)(value).pipe(
    Effect.mapError(() => invalidName('worktree', value)),
  );

const worktreeAt = (root: string, project: ProjectName, name: WorktreeName): Worktree => {
  const stateDir = stateDirOf(root);
  return {
    dir: root,
    envFile: join(stateDir, 'env'),
    frpcConfigFile: join(stateDir, 'frpc.toml'),
    name,
    project,
    stateDir,
    stateFile: stateFileOf(root),
  };
};

export { parseProjectName, parseWorktreeName, stateFileOf, worktreeAt };
export type { Worktree };
