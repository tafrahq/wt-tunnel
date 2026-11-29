/*
 * Every link and swap point on the page, so each is changed in one place. It imports nothing, so
 * vite.config.ts and apps/infra read it in Node too.
 */

/** The production origin. Canonical links point here on every stage. */
const siteUrl = 'https://wt.tafrahq.com/';

/** The public repository. It answers 404 until the repository is public. */
const githubUrl = 'https://github.com/tafrahq/wt-tunnel';

const npmUrls = {
  cli: 'https://www.npmjs.com/package/@tafrahq/wt-tunnel',
  client: 'https://www.npmjs.com/package/@tafrahq/wt-tunnel-client',
} as const;

const tafraUrl = 'https://tafrahq.com';

const logo = '/wt-tunnel.svg';

/**
 * The demo recording. `still`, its last frame, is shown instead of the animation to readers who ask
 * for reduced motion.
 */
const demo = {
  alt: 'Terminal recording: wt-tunnel prepare creates a server folder, wt-tunnel-server starts locally, wt-tunnel-client gives the worktree feat-x its URLs, and a browser request to it is redirected to sign-in.',
  height: 490,
  src: '/wt-tunnel-demo.gif',
  still: '/wt-tunnel-demo-still.png',
  width: 891,
} as const;

/**
 * Files the site serves straight from the repository: their path on the site, and in the
 * repository.
 */
const repoAssets: ReadonlyMap<string, string> = new Map([
  [logo, 'assets/brand/wt-tunnel.svg'],
  ['/favicon.ico', 'assets/brand/favicon.ico'],
  [demo.src, 'assets/demo/wt-tunnel-demo.gif'],
]);

export { demo, githubUrl, logo, npmUrls, repoAssets, siteUrl, tafraUrl };
