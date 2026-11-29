import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { page } from './render.ts';

const repo = new URL('../../../', import.meta.url).pathname;

// Spelled in pieces, so searching the repository for these names finds nothing.
const forbidden = [
  ['bra', 'vo'],
  ['suh', 'yl'],
  ['cos', 'mos'],
  ['.dev.', 'tafrahq.com'],
  ['wt-tunnel.', 'tafrahq.com'],
  ['auth-wt-tunnel.', 'tafrahq.com'],
  ['.tafra.', 'workers.dev'],
].map((parts: readonly string[]) => parts.join(''));

const skipped = new Set(['.alchemy', '.turbo', 'dist', 'node_modules']);
const text = /\.(?:css|html|json|md|ts|ya?ml)$/u;

/** The text files under a folder, outside dependencies and build output. */
const textFiles = async (folder: string): Promise<readonly string[]> => {
  const names = await readdir(folder);
  const nested = await Promise.all(
    names
      .filter((name) => !skipped.has(name))
      .map(async (name) => {
        const path = join(folder, name);
        const info = await stat(path);
        if (info.isDirectory()) {
          return textFiles(path);
        }
        return text.test(name) ? [path] : [];
      }),
  );
  return nested.flat();
};

const sources = [
  ...(await textFiles(join(repo, 'apps/website'))),
  ...(await textFiles(join(repo, 'apps/infra'))),
  join(repo, 'docs/website.md'),
  join(repo, '.github/workflows/website.yml'),
];

const contents: readonly (readonly [string, string])[] = [
  ['the rendered page', page.html],
  ...(await Promise.all(
    sources.map(async (file) => [file, await readFile(file, 'utf8')] as const),
  )),
];

describe('the website and its deployment', () => {
  it('reads every source file', () => {
    expect(sources).toContain(join(repo, 'apps/infra/alchemy.run.ts'));
    expect(sources).toContain(join(repo, 'apps/website/src/page.ts'));
  });

  it('mention no other product and no private host name', () => {
    const hits = contents.flatMap(([file, content]) =>
      forbidden
        .filter((term) => content.toLowerCase().includes(term))
        .map((term) => `${file}: ${term}`),
    );
    expect(hits).toStrictEqual([]);
  });
});
