# Changelog

All notable changes to the published packages (`@tafrahq/wt-tunnel-client`, `@tafrahq/wt-tunnel-server`, `@tafrahq/wt-tunnel`) and the image `ghcr.io/tafrahq/wt-tunnel-server` are listed here. They release together, at one version. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## 0.11.0 - 2026-11-29

### Changed

- **Breaking:** `@tafrahq/wt-tunnel-client`, `@tafrahq/wt-tunnel-server` and `@tafrahq/wt-tunnel` now need Node.js 26 or later (`engines` was `>=22`, and `>=22.22.3` for `wt-tunnel`), and they are built for Node 26. The `ghcr.io/tafrahq/wt-tunnel-server` image is based on `node:26-slim` instead of `node:22-slim`. Upgrade Node before you install this version.
- The packages are published to npmjs.com instead of GitHub Packages, so installing them needs no GitHub token: `npm install --global @tafrahq/wt-tunnel-client`. Remove any `@tafrahq:registry=https://npm.pkg.github.com` line from your `.npmrc`. Releases are staged through npm trusted publishing and approved by a maintainer with 2FA.
- The `ghcr.io/tafrahq/wt-tunnel-server` image installs the packed server CLI from its build context, so building it needs no registry token.

## 0.10.0 - 2026-10-29

### Changed

- A deploy no longer prints that it ignores the deploy file's `domains`, `allow` and `ca` once `.server/` exists. It compares them with the server config and warns only where they differ, naming both values.

### Added

- `wt-tunnel deploy --force` and `prepare --force` copy the deploy file's `domains` and `allow` into an existing server config, keeping the rest of it. The folder is checked with the new values before anything is written. They never replace the root; a different `ca` only warns, pointing at `wt-tunnel ca create --force`.

## 0.9.0 - 2026-10-29

### Changed

- **Breaking:** `wt-tunnel` takes no settings from flags. What a new server folder needs moves into `wt-tunnel.deploy.json`: `domains` (was `--domain`), `allow` (was `--allow-email` and `--allow-email-domain`), and an optional `ca` with `cert` and `key` (was `--ca-cert` and `--ca-key`) and `name` (was `ca create --name`). The deploy no longer prompts for domains or the allow list; it still asks for missing sign-in provider secrets at a terminal. Once `.server/` exists, its config still decides what the server does, and a deploy says when it ignores these fields.
- **Breaking:** `wt-tunnel ca create` takes no domains, `--name` or `--out-dir`: it signs for the server config's domains, else the deploy file's, and writes into the deploy file's server folder. `--config`, `--yes` and `--force` stay.
- **Breaking:** the deploy file's `fly` becomes `server`, with `"provider": "flyio"` beside the same fields, so other providers can come later: `"server": { "provider": "flyio", "org": ..., "app": ..., "region": ... }`.
- When the server config's domains include one the root does not cover, the deploy error says how to make a root that covers them all.

## 0.8.0 - 2026-10-29

### Changed

- **Breaking:** the deploy file names the sign-in host, like the tunnel host: add `"authHost": "<the authHost in .server/wt-tunnel-server.json>"` to `wt-tunnel.deploy.json` before you deploy this version. A zone in `dns` must cover it, and a deploy stops if it differs from the server folder's. A new server folder takes it from the deploy file, so `--auth-host` and its prompt are gone.

### Added

- The deploy file's Cloudflare `state` takes an optional `name`, so Alchemy keeps the state in the store `alchemy-state-store-<name>` instead of the account's default `alchemy-state-store`, for example one another Alchemy project already uses.

### Fixed

- `wt-tunnel plan`, `deploy` and `destroy` failed in 0.7.0 with `ERR_MODULE_NOT_FOUND` for `effect/dist/Crypto.js`: Alchemy cannot load Effect 4.1.0 yet. The CLIs use Effect 4.0.7 again, still with `@effect/platform-node-shared` pinned. `@tafrahq/wt-tunnel` also names `effect` 4.0.7 as a peer dependency, so npm installs that version next to Alchemy instead of the newest one. CI now installs the packed CLI with npm and loads Alchemy from it, as `plan` does.

## 0.7.0 - 2026-10-29

The first release from the new `tafrahq/wt-tunnel` repository, which starts with a fresh history.

### Fixed

- A fresh install of any of the CLIs crashed at start with `ERR_MODULE_NOT_FOUND` for `effect/dist/process/CommandLine.js`, because `@effect/platform-node` took the newest `@effect/platform-node-shared`, which needs a newer `effect`. The CLIs now use Effect 4.1.0 and pin `@effect/platform-node-shared` themselves.

## 0.6.0 - 2026-10-28

### Added

- The project is open source, under the MIT license, with contributing, security and conduct guides.
- A logo, used as the favicon of the server's `/ca` page and sign-in pages.
- Sign-in with GitHub, Microsoft (Entra ID) and Cloudflare Access, besides Google. The server config's `providers` sets any of them, and the sign-in page lets people choose when there are several. `wt-tunnel` reads each provider's client from `GOOGLE_*`, `GITHUB_*`, `MICROSOFT_*` or `CLOUDFLARE_ACCESS_*` when it creates a server folder.

### Changed

- **Breaking:** the server config's `google` moves under `providers`: `"providers": { "google": { ... } }`. Edit `.server/wt-tunnel-server.json` before you deploy this version.
- The sign-in host gets a public certificate from Let's Encrypt, so it no longer needs a TLS-terminating proxy such as a proxied Cloudflare record. `wt-tunnel` makes its DNS records DNS only. Let's Encrypt allows five certificates for one name a week, and the server requests one at each start.
- Apps no longer receive the `wt_session` cookie: the server removes it from each request after the sign-in check, so an app cannot reuse a visitor's session on other worktrees.
- `wt-tunnel init` also adds `.alchemy/` to `.gitignore`.
- `wt-tunnel prepare`, `plan` and `deploy`, without a terminal, say which missing inputs are flags and which are environment variables.
- `wt-tunnel-server start --detach` names `--state-dir` in its stop hint when you passed one.

## 0.5.0 - 2026-10-28

The first release of the self-hosted design. Earlier versions, which served worktrees through Cloudflare One, are no longer published.

### Added

- `@tafrahq/wt-tunnel-server`: the `wt-tunnel-server` CLI (`start`, `start --detach`, `stop`, `status`, `check`). It runs Caddy, frps and a Google sign-in service under one supervisor. Caddy issues dev-host certificates on demand from the deployment's own name-constrained root CA. The sign-in host serves the root at `/ca`, with trust steps per platform and an Apple profile.
- The image `ghcr.io/tafrahq/wt-tunnel-server`, which runs `wt-tunnel-server start` with the Caddy and frps it ships.
- `@tafrahq/wt-tunnel`: the `wt-tunnel` CLI (`init`, `ca create`, `prepare`, `plan`, `deploy`, `destroy`, `outputs`, `alchemy`). It deploys the image to one Fly.io Machine with Alchemy, from `wt-tunnel.deploy.json` and a server folder it creates on the first deploy. DNS records go in Cloudflare zones, or you create them in `manual` zones.

### Changed

- The per-worktree CLI is now `@tafrahq/wt-tunnel-client`, with the command `wt-tunnel-client`. It runs one frpc per worktree that dials out to the tunnel server. `wt-tunnel.json` is `{ domain, server: { host, port? }, apps }`.
- The package name `@tafrahq/wt-tunnel` now belongs to the deploy CLI.

### Removed

- The Cloudflare One mode, with its per-worktree tunnel and TLS router, `cloudflared` and the first-run setup.
