import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createBuilder } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url).pathname;
const outDirs: string[] = [];

const withEnv = async <Result>(
  env: Readonly<Record<string, string>>,
  run: () => Promise<Result>,
) => {
  const saved = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  Object.assign(process.env, env);
  try {
    return await run();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  }
};

/** Runs the real `vite build` for a stage into a scratch folder, and reads files back from it. */
const buildFor = async (stage: string) => {
  const outDir = await mkdtemp(join(tmpdir(), `wt-tunnel-website-${stage}-`));
  outDirs.push(outDir);
  await withEnv(
    { WT_SITE_ORIGIN: 'https://preview.example.com/', WT_SITE_STAGE: stage },
    async () => {
      // As `vite build` does: the client, then the server entry, which prerenders the pages.
      const builder = await createBuilder({ build: { outDir }, logLevel: 'silent', root });
      await builder.buildApp();
    },
  );
  return {
    files: await readdir(outDir),
    read: (file: string) => readFile(join(outDir, file), 'utf8'),
  };
};

afterAll(() => Promise.all(outDirs.map((dir) => rm(dir, { force: true, recursive: true }))));

const shared = [
  '404.html',
  '_headers',
  'assets',
  'favicon.ico',
  'index.html',
  'og.png',
  'robots.txt',
  'wt-tunnel-demo.gif',
  'wt-tunnel.svg',
];

describe('vite build', () => {
  it('builds a preview stage that search engines may not index', async () => {
    const { files, read } = await buildFor('preview');
    expect(files).toStrictEqual(expect.arrayContaining(shared));
    expect(files).not.toContain('sitemap.xml');
    const pages = await Promise.all([read('index.html'), read('404.html')]);
    expect(pages.join('')).toMatch(/(?:noindex, nofollow[^]*){2}/u);
    await expect(read('robots.txt')).resolves.toBe('User-agent: *\nDisallow: /\n');
    await expect(read('_headers')).resolves.toContain('X-Robots-Tag: noindex, nofollow');
    expect(pages[0]).toContain('content="https://preview.example.com/og.png"');
  });

  it('builds prod as the only indexable stage', async () => {
    const { files, read } = await buildFor('prod');
    expect(files).toStrictEqual(expect.arrayContaining([...shared, 'sitemap.xml']));
    const html = await read('index.html');
    expect(html).not.toContain('name="robots"');
    expect(html).toContain('<link rel="canonical" href="https://wt.tafrahq.com/" />');
    expect(html).toContain('<div id="root"><!--[/Page-->');
    await expect(read('robots.txt')).resolves.toContain('Allow: /');
    await expect(read('_headers')).resolves.not.toContain('X-Robots-Tag');
  });
});
