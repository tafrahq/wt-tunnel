import { join } from 'node:path';

import { cacheHome, pinnedBinary } from '@tafrahq/wt-tunnel-binaries';
import { frpPin } from '@tafrahq/wt-tunnel-binaries/frp';
import { Effect } from 'effect';

import { WtTunnelError } from './errors.ts';

const pin = frpPin('frpc');

/** `WT_TUNNEL_FRPC`, else the cached frpc, downloaded on first use. */
const frpcBinary = Effect.suspend(() => {
  const override = process.env.WT_TUNNEL_FRPC;
  if (override !== undefined && override !== '') {
    return Effect.succeed(override);
  }
  return pinnedBinary(pin, join(cacheHome(), 'wt-tunnel', 'frp', pin.version, 'frpc')).pipe(
    Effect.mapError(
      ({ message }: { readonly message: string }) =>
        new WtTunnelError({
          message: `${message} Set WT_TUNNEL_FRPC to an frpc ${pin.version} binary instead.`,
        }),
    ),
  );
});

export { frpcBinary };
