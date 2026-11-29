# Contributing to wt-tunnel

Thanks for helping. Bug reports, fixes, docs and ideas are all welcome. For a large change, open an issue first, so we can agree on the approach before you spend time on it.

Report security issues privately, as [SECURITY.md](SECURITY.md) describes, not in a public issue. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

You need [mise](https://mise.jdx.dev). It installs the pinned tools: pnpm and [nub](https://github.com/nubjs/nub) from `mise.toml`, and Node from `.node-version`, the one Node pin that mise, nub and CI all read. Development works on Linux and macOS.

```sh
git clone https://github.com/tafrahq/wt-tunnel && cd wt-tunnel
mise install
pnpm install
nub run check:quality   # format, lint, fallow, typecheck
nub run test
nub run build           # build every package that has a build
```

pnpm only installs and publishes packages: add a dependency with `pnpm --filter <package> add <name>`. nub runs everything else on stock Node: package scripts (`nub run <script>`), package bins (`nubx <bin>`) and TypeScript or JavaScript files (`nub <file>`). The root scripts call `turbo run`, and `turbo.json` holds the task graph. Shared tool versions and the Effect packages are pinned once, in the `catalog` in `pnpm-workspace.yaml`; packages list them as `catalog:`, and `pnpm publish` writes the pinned version into each published `package.json`.

The repository is a pnpm workspace run by Turborepo:

| Path                | What it is                                                                      |
| ------------------- | ------------------------------------------------------------------------------- |
| `apps/client`       | `@tafrahq/wt-tunnel-client`, the per-worktree CLI.                              |
| `apps/server`       | `@tafrahq/wt-tunnel-server`, the server CLI.                                    |
| `apps/cli`          | `@tafrahq/wt-tunnel`, which deploys the server to Fly.io with Alchemy.          |
| `apps/website`      | The website. Private; see [docs/website.md](docs/website.md).                   |
| `apps/infra`        | The website's Alchemy stack, which deploys it to Cloudflare. Private.           |
| `packages/contract` | What the apps must agree on. Private, compiled into each app.                   |
| `packages/binaries` | Pinned, checksum-verified frp and Caddy downloads. Private, compiled into each. |
| `docker/`           | The image's `Dockerfile`, which installs the published server CLI.              |
| `docs/`             | The design.                                                                     |

`build`, `typecheck` and `test` run per package and are cached, so a second run with no changes replays from the cache. `check:format` (oxfmt), `lint` (oxlint, type-aware) and `check:fallow` (dead code, duplication and complexity) read the whole repository against one root config each, so they run once at the root and are never cached. `check:root` type-checks the root's own files, such as `bump.config.ts`. `check:quality` runs all of them with every package's `typecheck`; `nub run format` fixes formatting. To run one task in one package, use a filter, for example `nubx turbo run test --filter @tafrahq/wt-tunnel-client`.

The published packages need Node.js 26 or later (`engines` in each `package.json`), tsdown builds for `node26`, and the server image is based on `node:26-slim`. Development uses the exact version in `.node-version`. When you raise the major version there, raise the other three with it, since that is a breaking change for users.

Each package's `tsconfig.json` extends `tsconfig.base.json`. Tests run with vitest's defaults in each package.

## Make a change

- Keep `nub run check:quality` and `nub run test` green. The lint and fallow rules are strict on purpose. When a rule is wrong for a file, turn it off for that file in the root config with a comment that says why, rather than in the code.
- Add or update tests for behavior you change. Tests should assert what a user sees: output, files, exit codes, HTTP responses.
- Update the README or doc that describes the behavior, in the same pull request.
- Use named exports only.
- Write commit messages in the imperative ("Add …", "Fix …"), with a body that says why when it isn't obvious.
- Add a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md) for anything a user would notice.

To try a change by hand, build and run the CLIs from the workspace:

```sh
nub run build
nub apps/server/dist/bin.js start --config path/to/.server --detach --https-port 8443 --http-port 8081
nub apps/client/dist/bin.js status
nub apps/cli/dist/bin.js plan       # run it from a deployment directory
```

A pull request that is ready for review (not a draft) gets preview builds of the three CLIs from [pkg.pr.new](https://github.com/stackblitz-labs/pkg.pr.new), with a comment that shows how to run each one. The previews are public, so anyone with the link can try a change before it is released.

[apps/cli/README.md](apps/cli/README.md#set-up-a-deployment) shows how to create a server folder with `wt-tunnel prepare` and test the server locally without deploying.

## Continuous integration

Each job installs nub with `nubjs/setup-nub`, at the version `mise.toml` pins, and Node from `.node-version`; `pnpm/setup` adds pnpm at the version in `packageManager`. CI runs the same `nub run` commands as above. The checks in `ci.yml` and the website's pull request check run on [Blacksmith](https://www.blacksmith.sh) runners (`blacksmith-*-ubuntu-2404`), which this repository's pull requests, forks included, get through the Blacksmith GitHub app; in a fork's own Actions, change their `runs-on` to `ubuntu-latest`. Everything that publishes or deploys (`publish.yml`, `preview.yml` and the website deploy) stays on GitHub-hosted `ubuntu-latest` runners; npm trusted publishing, which `publish.yml` uses, supports only GitHub-hosted runners.

- `.github/workflows/ci.yml` runs on every pull request, forks included, and on `main`. Its token is read-only, it gets no secrets, and it publishes nothing. The pnpm store is kept in the Actions cache, keyed by the lockfile (on Blacksmith, its colocated cache, still scoped per branch); nub keeps its store and Node toolchains in setup-nub's own cache.
- `.github/workflows/preview.yml` publishes [pkg.pr.new](https://github.com/stackblitz-labs/pkg.pr.new) previews of a pull request that is ready for review, but only for a branch of this repository. A fork's pull request gets no preview: a maintainer pushes it to a branch here first.
- `.github/workflows/publish.yml` runs only for a pushed `v*` tag. See [Releasing](#releasing).
- `.github/workflows/website.yml` checks the website on pull requests that touch it, and deploys it only by hand or from `main`. See [docs/website.md](docs/website.md#ci).

A cache hit restores only the files a task lists in `outputs` in `turbo.json`, and the hash covers only the package's own files unless `inputs` names others. When a task writes a new file, add it to `outputs`. When a test reads a file outside its package, add it to that task's `inputs`, as `@tafrahq/wt-tunnel-server#test` does for the brand mark. A task that depends on something outside the repository, such as the network, the clock or a deploy target, needs `"cache": false`.

## Brand assets

The logo's SVG sources are `assets/brand/wt-tunnel.svg` and `assets/brand/wt-tunnel-small.svg` (the simpler mark used at 32 pixels and below). The social preview's source is `.github/social-preview.svg`. After you edit one, export the PNGs in `assets/brand/png/`, `favicon.ico` and `.github/social-preview.png` again, and commit them with the source. The server inlines the small mark as its favicon (`apps/server/src/brand.ts`), and a test fails until that copy matches the file.

## Releasing

Maintainers release; contributors don't need this section.

One tag releases everything at one version. Release from an up-to-date `main` whose CI has passed, with entries under `## Unreleased` in `CHANGELOG.md`:

```sh
nub run release
```

It asks for the version, sets it in `apps/client/package.json`, `apps/cli/package.json` and `apps/server/package.json`, renames `## Unreleased` to `## X.Y.Z - <date>`, commits `Release X.Y.Z`, tags `vX.Y.Z` and pushes both. It stops before changing anything when there is no `Unreleased` section. The settings are in `bump.config.ts`.

The tag starts the release workflow (`.github/workflows/publish.yml`), which:

1. checks the three versions against the tag, and packs the three packages once. It does not run `nub run check:quality` again: CI runs it on every pull request and on `main`;
2. stages the three tarballs on npm with `npm stage publish`, through [trusted publishing](https://docs.npmjs.com/trusted-publishers): the job gets a short-lived npm token from its OIDC identity, and the repository holds no npm token. A staged version is not installable until a maintainer approves it with 2FA. A re-run skips a version npm already serves;
3. builds `ghcr.io/tafrahq/wt-tunnel-server:X.Y.Z`, also tagged with the commit SHA, from the server tarball it staged, and pushes it;
4. creates the GitHub Release `vX.Y.Z` with the version's `CHANGELOG.md` section as its notes.

Then approve each package, with 2FA:

```sh
npm stage list @tafrahq/wt-tunnel-client   # and @tafrahq/wt-tunnel, @tafrahq/wt-tunnel-server
npm stage approve <stage-id>
```

or approve them on npmjs.com. Until then the image and the GitHub Release exist, but `npm install` does not see the version.

Each package's trusted publisher on npmjs.com names the GitHub repository `tafrahq/wt-tunnel`, the workflow file `publish.yml` and the environment `npm`. Renaming the repository, the workflow file or the environment breaks publishing until the trusted publisher is updated. The `npm` environment should admit only `v*` tags.

A pre-release tag such as `v0.6.0-dev.1`, pushed by hand, stages the same set at that version under the npm dist-tag `dev` (never `latest`) and pushes the matching image tag, without touching `package.json`, for testing before a release. Its GitHub Release is marked as a pre-release and lists the commits. `wt-tunnel` X.Y.Z deploys the image X.Y.Z unless the deploy file names another `image`.

The workflows pin every action to a commit SHA, with the version in a comment. To update one, take the SHA of the new release's tag.

After the first release of a new image name, make the package public in GitHub (the org's Packages, the package, Package settings, Change visibility), or Fly cannot pull it.

### Publishing from a fork

The workflows publish under the `@tafrahq` npm scope and to `ghcr.io/tafrahq`. A fork that wants its own releases renames the scope to one it owns on npm, say `@acme`:

- the `name` of every package in `apps/*/package.json`, `packages/*/package.json`, the `@tafrahq/...` imports in the sources, the `--filter` names in the docs, and `pnpm-lock.yaml` (run `pnpm install`);
- the package names and image tags in `.github/workflows/publish.yml`;
- the image name in `apps/cli/src/config.ts` (the default `image` that `wt-tunnel` deploys) and the `org.opencontainers.image.source` label in `docker/Dockerfile`;
- the `repository`, `homepage` and `bugs` URLs in each `package.json`.

It then publishes the first version of each package by hand, and sets the fork's repository, `publish.yml` and an `npm` environment as each package's trusted publisher. `git grep -n tafrahq` lists every place. A fork that only deploys does not need any of this: set `image` in its deploy file to an image it builds, as [apps/server/README.md](apps/server/README.md#build-the-image) describes.
