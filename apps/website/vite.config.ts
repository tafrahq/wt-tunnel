import { plugin as htmlServer } from '@effect/ui/html/HtmlServerVite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import { siteUrl } from './src/site.ts';
import { outDir, siteOrigin } from './src/stage.ts';
import { sitePlugin } from './src/vite-site.ts';

/*
 * WT_SITE_STAGE is the Alchemy stage the build is for: only `prod` is indexable. WT_SITE_ORIGIN is
 * where the build is served, for the absolute share image URL, and defaults to the production
 * origin. deployment.ts sets both for a deploy.
 */
const stage = process.env.WT_SITE_STAGE;

export default defineConfig({
  build: {
    // Files, not data: URLs, so the Content-Security-Policy needs no data: source.
    assetsInlineLimit: 0,
    emptyOutDir: true,
    outDir: outDir(stage),
  },
  plugins: [
    tailwindcss(),
    sitePlugin(stage, siteOrigin(process.env.WT_SITE_ORIGIN)),
    // The page is prerendered at the production origin, so its absolute links are the real ones.
    htmlServer({ entry: '/src/entry.server.ts', origin: new URL(siteUrl).origin }),
  ],
});
