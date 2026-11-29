# The website

The website at [wt.tafrahq.com](https://wt.tafrahq.com) is one page, built with [Effect UI](https://ui.effect.website) and deployed to Cloudflare as static files by [Alchemy](https://alchemy.run).

| Path           | What it is                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `apps/website` | `@tafrahq/wt-tunnel-website`: the page, prerendered at build time and hydrated in the browser. |
| `apps/infra`   | `@tafrahq/wt-tunnel-infra`: the Alchemy stack `wt-tunnel-website`, in `alchemy.run.ts`.        |

Both are private and never published: `preview.yml`, `publish.yml` and `bump.config.ts` name only the three CLIs.

## Develop

```sh
nub run dev                                            # http://127.0.0.1:3300, or set PORT
nubx turbo run test --filter=@tafrahq/wt-tunnel-website
nubx turbo run build --filter=@tafrahq/wt-tunnel-website   # apps/website/dist/preview
```

- `src/site.ts` holds every link and swap point: the site URL, the GitHub and npm URLs, and the demo recording.
- `src/content.ts` holds the commands and the copy. Its commands are copied from the README, and `test/page.test.ts` fails when they no longer match it, so change both together.
- `src/Page.ts` is the page, an Effect UI component. `src/entry.server.ts` renders it, and `vite build` prerenders it to `index.html` and `404.html`. `src/main.ts` hydrates it, which makes the copy buttons work.
- The logo, favicon and demo GIF are served straight from `assets/` at the repository root. `public/` holds the share image (`og.png`, 1200 by 630, cut from `.github/social-preview.png`), the touch icon and a still of the demo's last frame, shown to readers who ask for reduced motion.

Effect UI is not on npm yet. `apps/website/package.json` installs `@effect/ui` from a [pkg.pr.new](https://pkg.pr.new) build pinned to one commit of [Effect-TS/ui](https://github.com/Effect-TS/ui). To update it, replace the commit in that URL with a newer one (every Effect UI package must use the same commit), run `pnpm install`, and check the page.

Effect UI needs Effect 4.1, while Alchemy 2.0.0-beta.84, which the CLIs and `apps/infra` use, cannot load it. So `apps/website` takes `effect` from the `website` catalog in `pnpm-workspace.yaml`, and every other package stays on the default catalog's 4.0.7. Nothing from the website runs next to Alchemy: the stack imports only `apps/website/deployment.ts`, which uses no Effect.

## Stages

Every deploy targets one Alchemy stage, with its own state and Worker. `apps/website/deployment.ts` is the stage map:

| Stage                     | Worker                      | Served at                                                   | Indexed |
| ------------------------- | --------------------------- | ----------------------------------------------------------- | ------- |
| `prod`                    | `wt-tunnel-website-prod`    | `https://wt.tafrahq.com` only                               | yes     |
| `preview`                 | `wt-tunnel-website`         | `https://wt-tunnel-website.<account subdomain>.workers.dev` | no      |
| `pr-<n>`, any other stage | `wt-tunnel-website-<stage>` | its own `workers.dev` address                               | no      |

Indexing is decided when the site is built, from the stage. Every stage but `prod` gets `<meta name="robots" content="noindex, nofollow">`, an `X-Robots-Tag: noindex, nofollow` header (from the `_headers` file), a `robots.txt` that disallows everything, and no sitemap. Each mode builds into its own folder, `dist/prod` or `dist/preview`, so one never uploads the other's files. The canonical link always points at production.

Only `prod` attaches a host name. Previews, pull request stages included, stay on `workers.dev`: a token that deploys them needs no permission on the DNS zone, and no pull request can attach or change a host name in it. `prod` attaches `wt.tafrahq.com` as a Worker custom domain, which creates and owns its DNS record. The stack creates no other DNS record.

`prod` refuses to plan or deploy unless `WT_SITE_PRODUCTION=1` is set.

Each Worker is assets-only: it uploads no code, and Cloudflare serves the files and the `_headers` rules itself, with a `Content-Security-Policy` that allows only the site's own scripts, styles and images.

## Deploy from a machine

Export a Cloudflare account ID and API token. Alchemy uses them instead of a saved profile.

```sh
export CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=...
nub run plan --stage preview      # what a deploy would change
nub run deploy --stage preview    # builds the site for the stage, then uploads it
```

The root `deploy`, `plan` and `destroy` scripts run `turbo run <task> --filter=@tafrahq/wt-tunnel-infra` and pass the arguments after them to Alchemy. With pnpm, write `pnpm run deploy`: `pnpm deploy` is a pnpm command that copies a package. Turbo runs in strict env mode, so only the variables `turbo.json` lists (`CLOUDFLARE_*`, `ALCHEMY_*`, `WT_SITE_*`, `CI`, `USER`, `USERNAME`) reach Alchemy. A bare `nub run deploy` deploys the stage `$ALCHEMY_STAGE` or `live_<user>`, never `prod`.

`WT_SITE_ORIGIN` sets the origin a preview is served from, such as `https://wt-tunnel-website.<account subdomain>.workers.dev/`, so its share image URL works before production exists. Without it, the share image points at production.

Alchemy keeps state in the account's Cloudflare state store (`Cloudflare.state()`, the `alchemy-state-store` Worker, with its keys in the account's Secrets Store), so deploys from a machine and from CI share it.

### Token permissions

- Account: Workers Scripts Edit, Account Settings Edit, Secrets Store Edit and Workers Tail Read. The last three let a new machine or a CI runner read the state store's credentials.
- For `prod` only, on the zone of `wt.tafrahq.com`: Zone Read, DNS Edit, Workers Routes Edit and SSL and Certificates Edit.

## Production

```sh
WT_SITE_PRODUCTION=1 nub run plan --stage prod
WT_SITE_PRODUCTION=1 nub run deploy --stage prod
```

To roll back, check out the commit to go back to and deploy `prod` again; the deploy uploads that commit's build. Cloudflare also keeps each Worker's earlier versions, which its dashboard can roll back to (the Worker's Deployments tab). `nub run destroy --stage <stage>` deletes a stage's Worker, and for `prod` its custom domain and that domain's DNS record. Destroy only stages you created.

## CI

`.github/workflows/website.yml` checks pull requests on a Blacksmith runner and deploys from a GitHub-hosted runner:

- A pull request that touches the website, forks included, type-checks, tests and builds it, with no secrets. Pull requests never deploy.
- "Run workflow" plans or deploys a stage by hand.
- A push to `main` that changes the website deploys it: to `prod` when the repository variable `WT_SITE_PRODUCTION` is `1`, otherwise to `preview`.

Deploys use the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Without them the deploy job stops before deploying, with a notice.
