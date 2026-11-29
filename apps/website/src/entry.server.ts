/// <reference types="@effect/ui/html/HtmlServerViteDocument" />
import { HtmlServer } from '@effect/ui/html';
import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServerResponse } from 'effect/http';
import { document } from 'virtual:@effect/ui/document';

import { NotFound, Page } from './page.ts';

const notFoundStatus = 404;

/*
 * The pages, rendered per request by `vite dev` and prerendered by `vite build`, which writes a 404
 * answer to 404.html. The prerender plugin reads the routes from the default export.
 */
const routes = Layer.mergeAll(
  HttpRouter.add('GET', '/', () =>
    HtmlServer.renderToHtml(Page, {}).pipe(
      Effect.map((page) => HttpServerResponse.html(document(page))),
    ),
  ),
  HttpRouter.add('GET', '/404', () =>
    HtmlServer.renderToHtml(NotFound, {}).pipe(
      Effect.map((page) =>
        HttpServerResponse.html(document(page)).pipe(HttpServerResponse.setStatus(notFoundStatus)),
      ),
    ),
  ),
);

const prerender = ['/', '/404'];

export { prerender };
export default routes;
