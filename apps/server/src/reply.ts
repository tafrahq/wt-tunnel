import type { IncomingMessage, ServerResponse } from 'node:http';

import { faviconLink } from './brand.ts';

const status = {
  badGateway: 502,
  badRequest: 400,
  forbidden: 403,
  found: 302,
  notFound: 404,
  ok: 200,
  serverError: 500,
  unauthorized: 401,
} as const;

/** What a route answers; one writer turns it into the HTTP response. */
interface Reply {
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
  readonly status: number;
}

const escapeHtml = (text: string) =>
  text.replaceAll(/[&<>"']/gu, (character) => `&#${character.codePointAt(0) ?? 0};`);

/** A small HTML page; `html` and `footer` go in as is, so escape anything user-controlled in them. */
const page = (
  code: number,
  text: { readonly footer?: string; readonly html: string; readonly title: string },
  setCookie: readonly string[] = [],
): Reply => ({
  body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${faviconLink}<title>${escapeHtml(text.title)}</title><h1>${escapeHtml(text.title)}</h1><p>${text.html}</p>${text.footer === undefined ? '' : `<p>${text.footer}</p>`}\n`,
  headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': setCookie },
  status: code,
});

const notFound = page(status.notFound, { html: 'Nothing lives here.', title: 'Not found' });

const redirect = (location: string, setCookie: readonly string[] = []): Reply => ({
  headers: { 'cache-control': 'no-store', location, 'set-cookie': setCookie },
  status: status.found,
});

const header = (request: IncomingMessage, name: string) => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const sendReply = (response: ServerResponse, reply: Reply) => {
  for (const [name, value] of Object.entries(reply.headers ?? {})) {
    if (typeof value === 'string' || value.length > 0) {
      response.setHeader(name, typeof value === 'string' ? value : [...value]);
    }
  }
  response.writeHead(reply.status);
  response.end(reply.body);
};

export { escapeHtml, header, notFound, page, redirect, sendReply, status };
export type { Reply };
