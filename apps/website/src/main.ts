import { HtmlHydrate } from '@effect/ui/html';
import { Effect, Layer } from 'effect';

import { Page } from './page.ts';

/*
 * Adopts the prerendered page and its state, which makes the copy buttons live. 404.html has no
 * Page to adopt.
 */
const root = document.querySelector('#root');
const text = document.querySelector('#state')?.textContent;
const state: unknown = text === undefined || text === null ? undefined : JSON.parse(text);
if (root !== null && typeof state === 'object' && state !== null && '/Page' in state) {
  Layer.launch(HtmlHydrate.hydrate(Page, {}, root, state)).pipe(Effect.runFork);
}
