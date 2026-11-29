import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { Effect } from 'effect';

/** A fresh directory in `parent`, deleted with everything in it when the scope closes. */
const scopedTempDir = (parent: string, prefix: string) =>
  Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(parent, prefix))),
    (dir) => Effect.promise(() => rm(dir, { force: true, recursive: true })),
  );

export { scopedTempDir };
