import { HttpRouter } from 'effect/http';
import { afterAll, describe, expect, it } from 'vitest';

import routes, { prerender } from '../src/entry.server.ts';

const { dispose, handler } = HttpRouter.toWebHandler(routes, { disableLogger: true });

afterAll(dispose);

const get = (path: string) => handler(new Request(new URL(path, 'https://example.com')));

describe('the server entry', () => {
  it('prerenders the page and the 404 page', () => {
    expect(prerender).toStrictEqual(['/', '/404']);
  });

  it('answers / with the page and its hydration state', async () => {
    const response = await get('/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const html = await response.text();
    expect(html).toContain('<div id="root"><!--[/Page-->');
    expect(html).toContain('<script type="application/json" id="state">{"/Page":{}');
  });

  it('answers /404 with a 404 and the not-found page, which the build writes to 404.html', async () => {
    const response = await get('/404');
    expect(response.status).toBe(404);
    await expect(response.text()).resolves.toContain('Page not found');
  });
});
