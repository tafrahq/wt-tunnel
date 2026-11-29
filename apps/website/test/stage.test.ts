import { describe, expect, it } from 'vitest';

import { siteUrl } from '../src/site.ts';
import { isIndexable, outDir, robotsMeta, siteOrigin, stageFiles } from '../src/stage.ts';

const nonProduction = [undefined, '', 'preview', 'pr-12', 'live_alice', 'production', 'PROD'];

describe('indexing by stage', () => {
  it('lets search engines index only the prod stage', () => {
    expect(isIndexable('prod')).toBe(true);
    expect(nonProduction.map((stage) => isIndexable(stage))).not.toContain(true);
  });

  it('builds prod and every other stage into separate folders', () => {
    expect(outDir('prod')).toBe('dist/prod');
    expect(new Set(nonProduction.map((stage) => outDir(stage)))).toStrictEqual(
      new Set(['dist/preview']),
    );
  });

  it('adds a noindex meta tag to every stage but prod', () => {
    expect(robotsMeta('prod')).toBe('');
    expect(new Set(nonProduction.map((stage) => robotsMeta(stage)))).toStrictEqual(
      new Set(['<meta name="robots" content="noindex, nofollow" />']),
    );
  });
});

describe('the files next to the page', () => {
  it('serves prod with an allow-all robots.txt, a sitemap and no X-Robots-Tag', () => {
    const files = stageFiles('prod');
    expect([...files.keys()].toSorted()).toStrictEqual(['_headers', 'robots.txt', 'sitemap.xml']);
    expect(files.get('robots.txt')).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}sitemap.xml\n`,
    );
    expect(files.get('sitemap.xml')).toContain(`<loc>${siteUrl}</loc>`);
    expect(files.get('_headers')).not.toContain('X-Robots-Tag');
  });

  it.each(nonProduction)(
    'serves stage %s with a disallow-all robots.txt, X-Robots-Tag and no sitemap',
    (stage) => {
      const files = stageFiles(stage);
      expect([...files.keys()].toSorted()).toStrictEqual(['_headers', 'robots.txt']);
      expect(files.get('robots.txt')).toBe('User-agent: *\nDisallow: /\n');
      expect(files.get('_headers')).toContain('  X-Robots-Tag: noindex, nofollow\n');
    },
  );

  it.each(['prod', 'preview'])('sends the security headers on stage %s', (stage) => {
    const headers = stageFiles(stage).get('_headers');
    expect(headers).toContain("Content-Security-Policy: default-src 'self'; script-src 'self'");
    expect(headers).toContain('X-Content-Type-Options: nosniff');
  });
});

describe('siteOrigin', () => {
  it.each([undefined, ''])('defaults to the production origin when it is %j', (origin) => {
    expect(siteOrigin(origin)).toBe(siteUrl);
  });

  it('accepts an https origin, with or without the trailing slash', () => {
    expect(siteOrigin('https://preview.example.com')).toBe('https://preview.example.com/');
    expect(siteOrigin('https://preview.example.com/')).toBe('https://preview.example.com/');
  });

  it.each(['http://example.com/', 'https://example.com/path', 'https://example.com/?a=1', 'nope'])(
    'refuses %s',
    (origin) => {
      expect(() => siteOrigin(origin)).toThrow(Error);
    },
  );
});
