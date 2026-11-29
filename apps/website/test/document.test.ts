import { readFile } from 'node:fs/promises';

import { HtmlServer } from '@effect/ui/html';
import { describe, expect, it } from 'vitest';

import { siteUrl } from '../src/site.ts';
import { fillIndexHtml } from '../src/vite-site.ts';
import { page } from './render.ts';

const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');

const documentFor = (stage: string | undefined, origin = siteUrl) =>
  HtmlServer.document(fillIndexHtml(indexHtml, stage, origin), page);

describe('the document head', () => {
  it.each([undefined, 'preview', 'pr-3', 'live_alice'])('is noindex on stage %s', (stage) => {
    expect(documentFor(stage)).toContain('<meta name="robots" content="noindex, nofollow" />');
  });

  it('is indexable on prod', () => {
    const html = documentFor('prod');
    expect(html).not.toContain('name="robots"');
    expect(html).not.toContain('<!--robots-->');
  });

  it('links to production as canonical, with absolute share URLs from the origin', () => {
    const html = documentFor('preview', 'https://preview.example.com/');
    expect(html).toContain(`<link rel="canonical" href="${siteUrl}" />`);
    expect(html).toContain(`<meta property="og:url" content="${siteUrl}" />`);
    expect(html).toContain(
      '<meta property="og:image" content="https://preview.example.com/og.png" />',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).not.toContain('__SITE_ORIGIN__');
  });

  it('carries the hydration state', () => {
    expect(documentFor('prod')).toContain('<script type="application/json" id="state">');
  });
});
