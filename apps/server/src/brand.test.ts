import { readFile } from 'node:fs/promises';

import { describe, expect, it } from '@effect/vitest';

import { markSvg } from './brand.ts';

describe('the favicon', () => {
  it('is the small mark from assets/brand', async () => {
    const file = await readFile(
      new URL('../../../assets/brand/wt-tunnel-small.svg', import.meta.url),
      'utf8',
    );
    expect(markSvg).toBe(file.trim());
  });
});
