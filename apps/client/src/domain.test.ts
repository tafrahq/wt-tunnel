import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';

import { WorktreeName } from './domain.ts';

describe('names', () => {
  it('accepts only DNS labels as worktree names', () => {
    expect.assertions(1);
    const isName = Schema.is(WorktreeName);
    expect(['feat-x', 'Feat_X', '-x'].map((name) => isName(name))).toStrictEqual([
      true,
      false,
      false,
    ]);
  });
});
