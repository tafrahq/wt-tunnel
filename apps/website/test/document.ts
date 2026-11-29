import { readFile } from 'node:fs/promises';

import { HtmlServer } from '@effect/ui/html';

/*
 * What the prerender plugin's virtual:@effect/ui/document does with the built index.html, applied
 * to the source index.html.
 */
const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');

const document = (rendered: HtmlServer.Rendered<unknown>): string =>
  HtmlServer.document(template, rendered);

export { document };
