import type { Server } from 'node:http';

import type { ServerConfig } from '@tafrahq/wt-tunnel-contract/server-config';
import { Console, Effect } from 'effect';

import { createSignIn } from './auth.ts';
import { ServerError } from './errors.ts';
import { authPort, loopback } from './render.ts';
import { readRootCa } from './root-ca.ts';
import { createAuthService } from './service.ts';
import { createCodeStore } from './session.ts';

/** Binds the auth service for the scope. */
const serve = (server: Server) =>
  Effect.acquireRelease(
    Effect.callback<void, ServerError>((resume) => {
      server.once('error', (error: Readonly<Error>) => {
        const message = `the auth service cannot listen on ${loopback}:${authPort}: ${error.message}`;
        resume(Effect.fail(new ServerError({ message })));
      });
      server.listen(authPort, loopback, () => {
        resume(Effect.void);
      });
    }),
    () =>
      Effect.sync(() => {
        server.close();
      }),
  );

/** The auth service, listening on the loopback address for the scope. */
const serveAuth = (config: ServerConfig) =>
  serve(
    createAuthService({
      codes: createCodeStore(),
      config,
      now: Date.now,
      rootCa: readRootCa(config),
      signIn: createSignIn(config),
    }),
  ).pipe(Effect.andThen(Console.log(`auth listening on ${loopback}:${authPort}`)));

export { serveAuth };
