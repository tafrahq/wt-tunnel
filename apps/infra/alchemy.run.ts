import { relative } from 'node:path';

import { providers, state, Worker } from '@alchemy.run/cloudflare';
import type { AssetsWithHash, WorkerBindingProps } from '@alchemy.run/cloudflare';
import { assets, stageDeployment } from '@tafrahq/wt-tunnel-website/deployment';
import { Stack } from 'alchemy';
import { Build } from 'alchemy/Command';
import { map as mapOutput } from 'alchemy/Output';
import { Effect } from 'effect';

/*
 * Alchemy keeps these paths in state. Relative to apps/infra, where the CLI runs, they stay the
 * same on every checkout.
 */
const fromHere = (path: string) => relative(process.cwd(), path);

/**
 * The wt-tunnel website: one assets-only Worker per stage, with no Worker code. The stage map,
 * including which stage gets the production host, is apps/website/deployment.ts. State is kept in
 * the Cloudflare account's Alchemy state store, so deploys from a machine and from CI share it.
 *
 * This is what Cloudflare.Website.StaticSite does, with the build's environment kept off the
 * Worker: StaticSite would also make it the Worker's bindings.
 */
const stack = Stack(
  'wt-tunnel-website',
  { providers: providers(), state: state() },
  Effect.gen(function* deployWebsite() {
    const { stage } = yield* Stack;
    const { build, worker } = stageDeployment(stage);
    const files = yield* Build('Build', { ...build, cwd: fromHere(build.cwd) });
    const website = yield* Worker<WorkerBindingProps, AssetsWithHash>('Website', {
      ...worker,
      assets: {
        ...assets,
        directory: files.outdir,
        // A build that wrote no files has no hash; the upload then fails on the empty folder.
        hash: mapOutput(files.hash.output, (hash) => hash ?? ''),
      },
    });
    return { url: website.url };
  }),
);

export default stack;
