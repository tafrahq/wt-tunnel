import { connect } from 'node:net';

import { Console, Effect } from 'effect';

import { readyMessage } from './daemon.ts';
import { loopback } from './render.ts';
import type { Ports } from './render.ts';

const pollInterval = '100 millis';

const ignoreSendError = () => {
  // A detached server outlives a parent that was killed while waiting for it.
};

const accepts = (port: number) =>
  Effect.callback<boolean>((resume) => {
    const socket = connect({ host: loopback, port });
    const settle = (open: boolean) => () => {
      socket.destroy();
      resume(Effect.succeed(open));
    };
    socket.once('connect', settle(true));
    socket.once('error', settle(false));
  });

const allAccept = (ports: Ports) =>
  Effect.all([ports.https, ports.http, ports.tunnel].map((port) => accepts(port))).pipe(
    Effect.map((open: readonly boolean[]) => open.every(Boolean)),
  );

/**
 * Waits until Caddy and frps accept connections on every public port, then logs `ready` and tells
 * the parent of a detached server over IPC.
 */
const announceWhenReady = (ports: Ports) =>
  Effect.gen(function* pollThenAnnounce() {
    while (!(yield* allAccept(ports))) {
      yield* Effect.sleep(pollInterval);
    }
    yield* Console.log(
      `ready: https on :${ports.https}, http on :${ports.http}, tunnel on :${ports.tunnel}`,
    );
    /*
     * With a callback, a parent that has already gone away is an error passed to it rather than an
     * 'error' event that would crash the server and orphan Caddy and frps.
     */
    process.send?.(readyMessage, undefined, undefined, ignoreSendError);
  });

export { announceWhenReady };
