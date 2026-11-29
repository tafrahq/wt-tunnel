import { dirname } from 'node:path';

import { Hostname } from '@tafrahq/wt-tunnel-contract';
import { Effect, FileSystem, Schema } from 'effect';

import { AppLabel, Port, ProjectName, WorktreeName } from './domain.ts';
import { WtTunnelError } from './errors.ts';
import type { Worktree } from './worktree.ts';

const stateVersion = 4;
const jsonIndent = 2;

const WorktreeState = Schema.Struct({
  domain: Hostname,
  ports: Schema.Record(AppLabel, Port),
  project: ProjectName,
  version: Schema.Literal(stateVersion),
  worktree: WorktreeName,
});
type WorktreeState = typeof WorktreeState.Type;

const StateJson = Schema.fromJsonString(WorktreeState);

const initialState = (
  project: ProjectName,
  worktree: WorktreeName,
  domain: Hostname,
): WorktreeState => ({
  domain,
  ports: {},
  project,
  version: stateVersion,
  worktree,
});

const VersionJson = Schema.fromJsonString(Schema.Struct({ version: Schema.Unknown }));

/** Names the version mismatch when that is the problem, since the schema error would not. */
const invalidState = (file: string, text: string, schemaMessage: string) => {
  const found = Schema.decodeUnknownOption(VersionJson)(text);
  const version = found._tag === 'Some' ? found.value.version : undefined;
  if (version !== undefined && version !== stateVersion) {
    return new WtTunnelError({
      message: `${file} was written by an older wt-tunnel-client (state version ${JSON.stringify(version)}, this one reads ${stateVersion}). Stop the processes named by the pid files in ${dirname(file)}, delete that directory, and run wt-tunnel-client worktree add again.`,
    });
  }
  return new WtTunnelError({ message: `${file} is not valid state: ${schemaMessage}` });
};

const decodeState = (file: string, text: string) =>
  Schema.decodeUnknownEffect(StateJson)(text).pipe(
    Effect.mapError((schemaError) => invalidState(file, text, schemaError.message)),
  );

const readState = (file: string) =>
  Effect.gen(function* readIfPresent() {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs.exists(file);
    return exists ? yield* decodeState(file, yield* fs.readFileString(file)) : undefined;
  });

/** The saved state when it is for the same names (a rerun), else a fresh one; other names fail. */
const startingState = (worktree: Worktree, domain: Hostname) =>
  Effect.gen(function* readOrCreate() {
    const existing = yield* readState(worktree.stateFile);
    if (existing === undefined) {
      return initialState(worktree.project, worktree.name, domain);
    }
    if (existing.project !== worktree.project || existing.worktree !== worktree.name) {
      return yield* new WtTunnelError({
        message: `${worktree.dir} is already provisioned as ${existing.project} ${existing.worktree}. Run \`wt-tunnel-client worktree remove\` first.`,
      });
    }
    return existing;
  });

const writeState = (file: string, state: WorktreeState) =>
  Effect.gen(function* writeAtomically() {
    const fs = yield* FileSystem.FileSystem;
    const encoded = yield* Schema.encodeEffect(WorktreeState)(state).pipe(Effect.orDie);
    const temp = `${file}.${process.pid}.tmp`;
    yield* fs.writeFileString(temp, `${JSON.stringify(encoded, undefined, jsonIndent)}\n`);
    yield* fs.rename(temp, file);
  });

export { initialState, readState, startingState, writeState };
export type { WorktreeState };
