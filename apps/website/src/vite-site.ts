import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname } from 'node:path';

import type { Plugin } from 'vite';

import { repoAssets } from './site.ts';
import { robotsMeta, stageFiles } from './stage.ts';

const repoFile = (path: string) => readFile(new URL(`../../../${path}`, import.meta.url));

const contentTypes: ReadonlyMap<string, string> = new Map([
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
]);

/** Index.html for a stage: the noindex meta tag where it applies, and the origin of absolute URLs. */
const fillIndexHtml = (html: string, stage: string | undefined, origin: string): string =>
  html.replace('<!--robots-->', robotsMeta(stage)).replaceAll('__SITE_ORIGIN__', origin);

/** The repository's brand and demo files, by their file name in the build. */
const repoAssetFiles = () =>
  Promise.all(
    [...repoAssets].map(async ([path, file]) => [path.slice(1), await repoFile(file)] as const),
  );

/** Answers a dev server request with a repository file, or a bare 500 when it cannot read it. */
const serveRepoFile = async (path: string, response: ServerResponse) => {
  try {
    const body = await repoFile(path);
    response.setHeader(
      'Content-Type',
      contentTypes.get(extname(path)) ?? 'application/octet-stream',
    );
    response.end(body);
  } catch {
    response.statusCode = 500;
    response.end();
  }
};

/**
 * Fills index.html for the stage, serves the repository's brand and demo files at the paths in
 * `repoAssets`, and writes them and the stage's robots.txt, _headers and sitemap into the client
 * build.
 */
const sitePlugin = (stage: string | undefined, origin: string): Plugin => ({
  configureServer: (server) => {
    server.middlewares.use((request, response, next) => {
      const path = repoAssets.get(request.url ?? '');
      if (path === undefined) {
        next();
        return;
      }
      void serveRepoFile(path, response);
    });
  },
  async generateBundle() {
    if (this.environment.name !== 'client') {
      return;
    }
    for (const [fileName, source] of [...(await repoAssetFiles()), ...stageFiles(stage)]) {
      this.emitFile({ fileName, source, type: 'asset' });
    }
  },
  name: 'wt-tunnel:site',
  transformIndexHtml: (html) => fillIndexHtml(html, stage, origin),
});

export { fillIndexHtml, sitePlugin };
