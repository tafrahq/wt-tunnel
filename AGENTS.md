# Scratch files

`/tmp` may be RAM-backed. Put scratch directories, clones, installs, logs and traces under `$TMPDIR`. Use `mktemp -d`
or `os.tmpdir()`; do not hardcode `/tmp`.

# Layout

- A pnpm workspace run by Turborepo. `apps/client` (`@tafrahq/wt-tunnel-client`), `apps/server`
  (`@tafrahq/wt-tunnel-server`) and `apps/cli` (`@tafrahq/wt-tunnel`) are the published CLIs. `packages/contract` and
  `packages/binaries` are private and compiled into each app by tsdown. CONTRIBUTING.md describes each path.
- `mise install` installs the pinned tools: pnpm and nub from `mise.toml`, Node from `.node-version`. mise, nub and CI
  read that one Node pin.
- Run scripts from the repository root with nub (`nub run build`, `nub run test`). The root scripts call `turbo run`;
  `turbo.json` holds the task graph and caching. nub runs TypeScript and JavaScript files (`nub <file>`), package
  scripts (`nub run`) and package bins (`nubx`) on stock Node. pnpm only installs and publishes packages: add a
  dependency with `pnpm --filter <package> add <name>`. Do not add bun or tsx.
- Shared tool versions and every Effect package are pinned once in the `catalog` of `pnpm-workspace.yaml`; packages
  list them as `catalog:`. Effect stays on 4.0.7 exactly: Alchemy 2.0.0-beta.84 cannot load Effect 4.1. The
  `overrides` there keep transitive Effect packages on the catalog version too.
- Relative imports name the file (`./config.ts`). Only erasable TypeScript syntax is allowed (no enums, namespaces or
  parameter properties); `erasableSyntaxOnly` in `tsconfig.base.json` enforces it. Named exports only.
- Turbo runs tasks in strict env mode: a task sees only the variables `turbo.json` lists. When a test reads a file
  outside its package, add it to that task's `inputs`.

# Node support

- Development and CI run the exact Node in `.node-version`. The published packages need Node 26 or later (`engines`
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
