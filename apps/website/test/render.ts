import { HtmlServer } from '@effect/ui/html';
import { Effect } from 'effect';

import { NotFound, Page } from '../src/page.ts';

/** The page and the 404 page as the server renders them. */
const page = await Effect.runPromise(HtmlServer.renderToHtml(Page, {}));
const notFound = await Effect.runPromise(HtmlServer.renderToHtml(NotFound, {}));

/** The page's markup with the entities a text node or attribute escapes turned back into text. */
const pageText = page.html
  .replaceAll('&lt;', '<')
  .replaceAll('&gt;', '>')
  .replaceAll('&quot;', '"')
  .replaceAll('&#39;', "'")
  .replaceAll('&amp;', '&');

export { notFound, page, pageText };
