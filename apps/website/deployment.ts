/*
 * The stage map that apps/infra deploys: which Worker each Alchemy stage gets, where it is served,
 * and how the site is built for it.
 *
 * - `prod` serves the production host as a Worker custom domain, with no workers.dev URL, and is
 *   the only indexable stage. It refuses to run unless WT_SITE_PRODUCTION=1 is set.
 * - `preview` is the shared preview, at wt-tunnel-website.<account subdomain>.workers.dev.
 * - Any other stage, `pr-<n>` included, gets a Worker of its own on workers.dev.
 *
 * Only prod touches the DNS zone. Previews stay on workers.dev, so a token that deploys them needs
 * no permission on the zone, and no pull request can attach or change a host name in it.
 */
import { siteUrl } from './src/site.ts';
import { outDir, siteOrigin } from './src/stage.ts';

/** The production host, attached only by the `prod` stage. */
const productionHost = new URL(siteUrl).host;

const websiteDir = import.meta.dirname;

/*
 * Lowercase letters, digits, - and _, as in Alchemy's default `live_<user>` stage. The stage ends
 * up in a Worker name and a workers.dev host name, so nothing else gets through.
 */
const validStage = /^[\da-z][\d_a-z-]{0,39}$/u;

const workerName = (stage: string) => {
  if (stage === 'prod') {
    return 'wt-tunnel-website-prod';
  }
  if (stage === 'preview') {
    return 'wt-tunnel-website';
  }
  return `wt-tunnel-website-${stage.replaceAll('_', '-')}`;
};

interface StageDeployment {
  readonly build: {
    readonly command: string;
    readonly cwd: string;
    readonly env: { readonly WT_SITE_ORIGIN: string; readonly WT_SITE_STAGE: string };
    readonly outdir: string;
  };
  readonly worker: {
    readonly domain?: string;
    readonly name: string;
    readonly workersDev: boolean;
  };
}

/**
 * The build and the Worker props for a stage. The build reads the stage and origin from its
 * environment, through turbo's `env` for the website's build. Each indexing mode builds into a
 * folder of its own, so one stage never uploads another's output.
 */
const stageDeployment = (
  stage: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): StageDeployment => {
  if (!validStage.test(stage)) {
    throw new Error(
      `Stage "${stage}" must be lowercase letters, digits, - and _, starting with a letter or digit.`,
    );
  }
  const production = stage === 'prod';
  if (production && env.WT_SITE_PRODUCTION !== '1') {
    throw new Error(
      `The prod stage attaches ${productionHost} as a Worker custom domain and is off by default. Set WT_SITE_PRODUCTION=1 to plan or deploy it.`,
    );
  }
  const origin = production ? siteUrl : siteOrigin(env.WT_SITE_ORIGIN);
  const name = workerName(stage);
  return {
    build: {
      command: 'pnpm exec turbo run build --filter=@tafrahq/wt-tunnel-website',
      cwd: websiteDir,
      env: { WT_SITE_ORIGIN: origin, WT_SITE_STAGE: stage },
      outdir: outDir(stage),
    },
    worker: production
      ? { domain: productionHost, name, workersDev: false }
      : { name, workersDev: true },
  };
};

/** How Cloudflare serves the files: `/` from index.html, and 404.html for anything else. */
const assets = {
  htmlHandling: 'auto-trailing-slash',
  notFoundHandling: '404-page',
} as const;

export { assets, productionHost, stageDeployment };
