/*
 * What a build serves besides the page, decided by the deploy stage at build time. Only `prod` is
 * indexable. Every other stage, and a build with no stage, gets a noindex meta tag, an X-Robots-Tag
 * header, a robots.txt that disallows everything, and no sitemap.
 */
import { siteUrl } from './site.ts';

const isIndexable = (stage: string | undefined): boolean => stage === 'prod';

/** The build output folder for a stage, so a preview build never overwrites a production one. */
const outDir = (stage: string | undefined): string =>
  isIndexable(stage) ? 'dist/prod' : 'dist/preview';

/**
 * The origin a build is served from, as `https://host/`, for absolute URLs such as the share image.
 * Defaults to the production origin.
 */
const siteOrigin = (origin: string | undefined): string => {
  if (origin === undefined || origin === '') {
    return siteUrl;
  }
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error(
      `WT_SITE_ORIGIN must be an https origin such as https://example.com/, not ${origin}`,
    );
  }
  return url.href;
};

const noindex = 'noindex, nofollow';

/** The `<meta name="robots">` tag, or nothing for an indexable build. */
const robotsMeta = (stage: string | undefined): string =>
  isIndexable(stage) ? '' : `<meta name="robots" content="${noindex}" />`;

// No inline scripts or style attributes on the page: the hydration state is JSON, which never runs.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const headers = (stage: string | undefined) =>
  [
    '/*',
    ...(isIndexable(stage) ? [] : [`  X-Robots-Tag: ${noindex}`]),
    `  Content-Security-Policy: ${contentSecurityPolicy}`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n');

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${siteUrl}</loc></url>
</urlset>
`;

/** The files a build writes next to the page: robots.txt, Cloudflare's _headers and the sitemap. */
const stageFiles = (stage: string | undefined): ReadonlyMap<string, string> =>
  isIndexable(stage)
    ? new Map([
        ['robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}sitemap.xml\n`],
        ['_headers', headers(stage)],
        ['sitemap.xml', sitemap],
      ])
    : new Map([
        ['robots.txt', 'User-agent: *\nDisallow: /\n'],
        ['_headers', headers(stage)],
      ]);

export { isIndexable, outDir, robotsMeta, siteOrigin, stageFiles };
