import { request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';

import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Effect } from 'effect';

import { createSignIn } from '../src/auth.ts';
import { readRootCa } from '../src/root-ca.ts';
import { createAuthService } from '../src/service.ts';
import { createCodeStore } from '../src/session.ts';
import { testConfig } from './fixtures.ts';

interface Reply {
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
  readonly status: number;
}

const now = Date.UTC(2026, 9, 28);
const appHost = 'app.feat-x.dev.example.test';

interface SendOptions {
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
}

/** One request to the service on `port`, with the Host header Caddy would pass on. */
const sendTo =
  (port: number) =>
  (host: string, path: string, options: SendOptions = {}) =>
    Effect.callback<Reply>((resume) => {
      const outgoing = httpRequest(
        {
          headers: { host, ...options.headers },
          host: '127.0.0.1',
          method: options.method ?? 'GET',
          path,
          port,
        },
        (response) => {
          let body = '';
          response.on('data', (chunk: Buffer) => {
            body += chunk.toString();
          });
          response.on('end', () => {
            resume(
              Effect.succeed({ body, headers: response.headers, status: response.statusCode ?? 0 }),
            );
          });
        },
      );
      outgoing.end(options.body);
    });

/** A running auth service on a free loopback port, closed when the scope ends. */
const serviceWith = (config: ServerConfig) =>
  Effect.gen(function* startService() {
    const codes = createCodeStore();
    const server = createAuthService({
      codes,
      config,
      now: () => now,
      rootCa: readRootCa(config),
      signIn: createSignIn(config),
    });
    const port = yield* Effect.acquireRelease(
      Effect.callback<number>((resume) => {
        server.listen(0, '127.0.0.1', () => {
          const info = server.address();
          resume(Effect.succeed(typeof info === 'object' && info !== null ? info.port : 0));
        });
      }),
      () =>
        Effect.sync(() => {
          server.closeAllConnections();
          server.close();
        }),
    );
    return { codes, send: sendTo(port) };
  });
const service = serviceWith(testConfig);

/** What Caddy's forward_auth sends for a request to the dev host. */
const forwarded = (
  method: string,
  uri: string,
  headers: Readonly<Record<string, string>> = {},
) => ({
  headers: {
    'x-forwarded-host': appHost,
    'x-forwarded-method': method,
    'x-forwarded-proto': 'https',
    'x-forwarded-uri': uri,
    ...headers,
  },
});

export { appHost, forwarded, now, service, serviceWith };
