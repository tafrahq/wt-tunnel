import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  developerCommands,
  installCommands,
  projectConfig,
  serverCommands,
} from '../src/content.ts';
import { demo, githubUrl, npmUrls, tafraUrl } from '../src/site.ts';
import { notFound, page, pageText } from './render.ts';

const readme = await readFile(new URL('../../../README.md', import.meta.url), 'utf8');

describe('the page', () => {
  it.each(['problem', 'how-it-works', 'features', 'quick-start', 'demo'])(
    'has the section %s under its own heading',
    (id) => {
      expect(page.html).toContain(`aria-labelledby="${id}-title" id="${id}"`);
      expect(page.html).toContain(`id="${id}-title"`);
    },
  );

  it('has one h1, the pitch', () => {
    expect(page.html.match(/<h1[ >]/gu)).toHaveLength(1);
    expect(pageText).toContain('Private HTTPS URLs for every git worktree</h1>');
  });

  it.each([
    githubUrl,
    npmUrls.cli,
    npmUrls.client,
    `${githubUrl}/blob/main/LICENSE`,
    tafraUrl,
    '#quick-start',
  ])('links to %s', (href) => {
    expect(page.html).toContain(`href="${href}"`);
  });

  it('names the public repository, Tafra and the license in its words', () => {
    expect(githubUrl).toBe('https://github.com/tafrahq/wt-tunnel');
    expect(pageText).toContain('View on GitHub');
    expect(pageText).toContain('Built by Tafra');
    expect(pageText).toContain('Copyright (c) 2026 Tafra');
  });
});

describe('the commands on the page', () => {
  it.each([
    ['sh', serverCommands],
    ['json', projectConfig],
    ['sh', developerCommands],
  ])('shows a %s block exactly as the README has it', (language, block) => {
    expect(readme).toContain(`\n\`\`\`${language}\n${block}\n\`\`\`\n`);
    expect(pageText).toContain(block);
  });

  it.each(installCommands.map(({ command }) => command))(
    'shows the install command %s as the README has it',
    (command) => {
      expect(readme.split('\n').some((line) => line.startsWith(`${command} `))).toBe(true);
      expect(pageText).toContain(command);
    },
  );

  it('gives each command a copy button with its own label', () => {
    const labels = page.html.match(/<button [^>]*aria-label="[^"]+"/gu) ?? [];
    expect(labels).toHaveLength(installCommands.length * 2 + 3);
    expect(new Set(labels).size).toBe(installCommands.length + 3);
  });
});

describe('the Node requirement on the page', () => {
  const requirement = 'Node.js 26 or later';

  it.each(['cli', 'client', 'server'])(
    'matches the engines of the published %s package',
    async (app) => {
      const manifest: unknown = JSON.parse(
        await readFile(new URL(`../../${app}/package.json`, import.meta.url), 'utf8'),
      );
      expect(manifest).toMatchObject({ engines: { node: '>=26' } });
    },
  );

  it('is said the same way on the page and in the README', () => {
    expect(pageText).toContain(`Needs ${requirement}.`);
    expect(readme).toContain(`They need ${requirement}, on Linux or macOS.`);
    expect(pageText).toContain(`They need ${requirement}, on Linux or macOS.`);
  });
});

describe('the demo and the diagram', () => {
  it('shows the demo with its size, alt text and a still for reduced motion', () => {
    expect(page.html).toContain(`src="${demo.src}"`);
    expect(page.html).toContain(`height="${String(demo.height)}"`);
    expect(page.html).toContain(`width="${String(demo.width)}"`);
    expect(pageText).toContain(`alt="${demo.alt}"`);
    expect(page.html).toContain(
      `<source media="(prefers-reduced-motion: reduce)" srcset="${demo.still}">`,
    );
  });

  it('labels both drawings of the diagram with its caption', () => {
    expect(page.html.match(/<svg [^>]*aria-labelledby="diagram-caption"/gu)).toHaveLength(2);
    expect(page.html).toContain('id="diagram-caption"');
  });

  it('uses example.com in every sample host name', () => {
    const hosts = pageText.match(/\b[\d.a-z-]+\.(?:com|dev|io|app|net|org)\b/gu) ?? [];
    const allowed = /(?:^|\.)(?:example\.com|github\.com|npmjs\.com|tafrahq\.com|fly\.io)$/u;
    expect(hosts.filter((host) => !allowed.test(host))).toStrictEqual([]);
  });
});

describe('the 404 page', () => {
  it('links back to the home page', () => {
    expect(notFound.html).toContain('Page not found');
    expect(notFound.html).toContain('href="/"');
  });
});
