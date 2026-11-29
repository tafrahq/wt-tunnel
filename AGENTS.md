# Scratch files

`/tmp` may be RAM-backed. Put scratch directories, clones, installs, logs and traces under `$TMPDIR`. Use `mktemp -d`
or `os.tmpdir()`; do not hardcode `/tmp`.

# Layout

- A pnpm workspace run by Turborepo. `apps/client` (`@tafrahq/wt-tunnel-client`), `apps/server`
  (`@tafrahq/wt-tunnel-server`) and `apps/cli` (`@tafrahq/wt-tunnel`) are the published CLIs; `apps/website` and
  `apps/infra` are the website and its deployment. `packages/contract` and
  `packages/binaries` are private and compiled into each app by tsdown. CONTRIBUTING.md describes each path.
- `mise install` installs the pinned tools: pnpm and nub from `mise.toml`, Node from `.node-version`. mise, nub and CI
  read that one Node pin.
- Run scripts from the repository root with nub (`nub run build`, `nub run test`). The root scripts call `turbo run`;
  `turbo.json` holds the task graph and caching. nub runs TypeScript and JavaScript files (`nub <file>`), package
  scripts (`nub run`) and package bins (`nubx`) on stock Node. pnpm only installs and publishes packages: add a
  dependency with `pnpm --filter <package> add <name>`. Do not add bun or tsx.
- Shared tool versions and every Effect package are pinned once in the `catalog` of `pnpm-workspace.yaml`; packages
  list them as `catalog:`. Effect stays on 4.0.7 exactly: Alchemy 2.0.0-beta.84 cannot load Effect 4.1. The
  `overrides` there keep transitive Effect platform packages on the catalog version too. Only `apps/website` uses the
  `website` catalog's Effect 4.1.
- Relative imports name the file (`./config.ts`). Only erasable TypeScript syntax is allowed (no enums, namespaces or
  parameter properties); `erasableSyntaxOnly` in `tsconfig.base.json` enforces it. Named exports only.
- Turbo runs tasks in strict env mode: a task sees only the variables `turbo.json` lists. When a test reads a file
  outside its package, add it to that task's `inputs`.

# Website and deployment

- `apps/website` (`@tafrahq/wt-tunnel-website`) is the website, an Effect UI page prerendered by Vite and hydrated in
  the browser. `apps/infra` (`@tafrahq/wt-tunnel-infra`) is its Alchemy stack, `wt-tunnel-website`, which deploys an
  assets-only Cloudflare Worker per stage. Both are private and never published. docs/website.md describes them.
- The website takes Effect 4.1 from the `website` catalog, because `@effect/ui` needs it; everything else, `apps/infra`
  included, stays on the default catalog's 4.0.7. `@effect/ui` comes from a pkg.pr.new build pinned to one commit.
- The stage map is `apps/website/deployment.ts`. Only `prod` is indexable and attaches a host name, and it refuses to
  run unless `WT_SITE_PRODUCTION=1` is set. Every other stage, `pr-<n>` included, stays on workers.dev with noindex.
- `nub run deploy --stage <stage>`, `nub run plan --stage <stage>`, `nub run destroy --stage <stage>`, with
  `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the environment. Never `pnpm deploy`, a pnpm built-in. Never
  plan, deploy or destroy `prod`, and never destroy a stage you did not create, without the owner.
- The page's commands are copied from the README, and a test fails when they differ: change both together.

# Node support

- Development and CI run the exact Node in `.node-version`. The published packages need Node.js 26 or later (`engines`
  in each app's `package.json`), tsdown builds for `node26`, and the server image is based on `node:26-slim`. Keep the
  four on one major version; raising it is a breaking change for users and needs a CHANGELOG entry.

# Quality

Run `nub run check:quality` (format, lint, fallow, typecheck) and `nub run test` before committing, and `nub run build`
after changing a package's build. `nub run format` fixes formatting. The oxlint and fallow rules are strict on purpose:
do not add baselines, relax thresholds or widen exceptions to silence a finding. When a rule is wrong for a file, turn
it off for that file in the root config with a comment that says why.

# Releases

`nub run release` (bumpp, configured in `bump.config.ts`) tags a release, and the tag publishes the packages and the
server image. Never push a release tag or run the publish, preview or release workflows without the owner. CONTRIBUTING.md
describes the release.
