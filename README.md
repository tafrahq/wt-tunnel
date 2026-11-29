<p align="center"><img src="assets/brand/wt-tunnel.svg" width="96" height="96" alt="wt-tunnel logo: a tunnel portal with a git branch running into it"></p>

# wt-tunnel

**Private HTTPS URLs for every git worktree, through a tunnel server you run yourself.**

[![npm: @tafrahq/wt-tunnel-client](https://img.shields.io/npm/v/@tafrahq/wt-tunnel-client?label=wt-tunnel-client)](https://www.npmjs.com/package/@tafrahq/wt-tunnel-client)
[![npm: @tafrahq/wt-tunnel](https://img.shields.io/npm/v/@tafrahq/wt-tunnel?label=wt-tunnel)](https://www.npmjs.com/package/@tafrahq/wt-tunnel)
[![npm: @tafrahq/wt-tunnel-server](https://img.shields.io/npm/v/@tafrahq/wt-tunnel-server?label=wt-tunnel-server)](https://www.npmjs.com/package/@tafrahq/wt-tunnel-server)
[![CI](https://github.com/tafrahq/wt-tunnel/actions/workflows/ci.yml/badge.svg)](https://github.com/tafrahq/wt-tunnel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Run `wt-tunnel-client worktree add myapp feat-x` in a worktree, and its dev servers open at `https://feat-x.dev.example.com` and `https://api.feat-x.dev.example.com` in any browser, after a sign-in that only the people you allow can pass.

Website: [wt.tafrahq.com](https://wt.tafrahq.com)

<p align="center"><img src="assets/demo/wt-tunnel-demo.gif" width="900" alt="Terminal demo: wt-tunnel prepare creates a server folder, wt-tunnel-server starts locally, wt-tunnel-client gives a worktree its URLs, and a browser request is redirected to sign-in"></p>

<p align="center"><sub>Real output, with the server on the same machine and example.com names. A real setup deploys the server with <code>wt-tunnel deploy</code>.</sub></p>

## The problem

Git worktrees let you run several branches at once, but every dev server still lands on `localhost:<some port>`. Ports collide, cookies and OAuth redirects leak between branches, and showing a branch to a teammate, a phone or a reviewer means a public tunnel that anyone can open, with a certificate that writes the branch name into public Certificate Transparency logs. wt-tunnel gives each worktree and app its own stable HTTPS host name on a domain you own, behind a sign-in you control.

## Why

- **One URL per worktree and app.** Run many branches side by side without port juggling. Each app gets its own host name, so cookies, OAuth redirects and CORS work as they do in production. WebSockets pass through, so Vite HMR works.
- **No public certificates.** Public certificate authorities log every certificate in Certificate Transparency logs, which would publish every branch name. wt-tunnel's server issues certificates from your own root CA instead. The root is name-constrained to your dev domains, so a device that trusts it trusts nothing else.
- **Sign-in in front of every URL.** People sign in with Google, GitHub, Microsoft or Cloudflare Access, whichever you set up, and only the emails and email domains you allow get through. One sign-in covers every worktree under a dev domain.
- **No device agent, no VPN.** A teammate, a phone or a design reviewer needs a browser and the root CA, trusted once. The dev machine needs no root access and opens no port: one `frpc` per worktree dials out to the server.
- **Self-hosted and small.** The server is one container with Caddy, frps and the sign-in service. The `wt-tunnel` CLI deploys it to one Fly.io Machine, or you run the image on any host.

## How it works

```mermaid
flowchart LR
  browser["Browser<br/>https://app.feat-x.dev.example.com"]
  subgraph server["Tunnel server (one Fly Machine, or any host)"]
    caddy["Caddy :443<br/>certificates from your root CA"]
    auth["Sign-in service<br/>Google, GitHub, Microsoft,<br/>Cloudflare Access; allow list"]
    frps["frps :7000"]
  end
  subgraph dev["Dev machine"]
    frpc["frpc (one per worktree)"]
    app["app on 127.0.0.1:4123"]
  end
  browser -- HTTPS --> caddy
  caddy -- "signed in?" --> auth
  caddy --> frps
  frpc -- "tunnel, dialed out" --> frps
  frpc --> app
```

1. `*.dev.example.com` points at the server. Caddy answers with a certificate it signs on demand from your root, for hosts under your dev domains only.
2. Caddy asks the sign-in service about every request. Without a valid session cookie, the browser goes to the sign-in provider and back. The app never sees that cookie.
3. frps hands the request to the `frpc` that registered that host name, and `frpc` passes it to the app on `127.0.0.1`.

[docs/server-mode.md](docs/server-mode.md) describes the design, the server config and the sign-in flow in detail.

## Quick start

There are three roles. One person runs the server for a team, a repository adds a config file, and each developer installs the client.

First, [install](#install) the CLIs you need.

### Run a server

You need a domain whose DNS you control, a [Fly.io](https://fly.io) account, an OAuth client with at least one sign-in provider (Google, GitHub, Microsoft or Cloudflare Access), Node.js 26 or later, and `openssl`.

```sh
mkdir my-wt-tunnel && cd my-wt-tunnel
wt-tunnel init                      # writes a commented wt-tunnel.deploy.json
$EDITOR wt-tunnel.deploy.json       # Fly app, hosts, dev domains, who may sign in, DNS zones
export FLY_API_TOKEN=... GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=...   # or GOOGLE_*, MICROSOFT_*, CLOUDFLARE_ACCESS_*
wt-tunnel deploy
```

The first deploy creates `.server/`, which holds the server config, a new root CA and generated secrets. Back it up and never commit it. With Cloudflare DNS, the deploy also creates the DNS records. With a `manual` zone, `wt-tunnel outputs` lists the records to create. Then open `https://auth-wt-tunnel.example.com/ca` on each device to trust the root.

[apps/cli/README.md](apps/cli/README.md) walks through every step. To run the server on your own host instead, see [apps/server/README.md](apps/server/README.md).

### Add wt-tunnel to a project

Commit a `wt-tunnel.json` at the repository root:

```json
{
  "domain": "dev.example.com",
  "server": { "host": "wt-tunnel.example.com" },
  "apps": {
    "root": { "portEnv": "PORT" },
    "api": { "portEnv": "API_PORT" }
  }
}
```

The app labelled `root` gets `https://<worktree>.dev.example.com`, and every other app gets `https://<app>.<worktree>.dev.example.com`. Dev servers must listen on `127.0.0.1` at the port in their variable. Vite also needs `server.allowedHosts: ['.dev.example.com']`.

### Set up as a developer

```sh
export WT_TUNNEL_SERVER_TOKEN=...   # tunnelToken from the server's .server/wt-tunnel-server.json
git worktree add -b feat-x ../myapp-feat-x && cd ../myapp-feat-x
wt-tunnel-client worktree add myapp feat-x
eval "$(wt-tunnel-client env)"      # exports PORT, API_PORT and WT_TUNNEL_HOST
npx vite --host 127.0.0.1 --port "$PORT" --strictPort   # for example
```

Trust the root CA once per device, from the server's `/ca` page. `wt-tunnel-client worktree remove` stops the tunnel and releases the ports. [apps/client/README.md](apps/client/README.md) covers every command.

## Install

The three CLIs are published to npm under `@tafrahq`. They need Node.js 26 or later, on Linux or macOS.

| Package                                              | Command            | Who needs it                                   |
| ---------------------------------------------------- | ------------------ | ---------------------------------------------- |
| [`@tafrahq/wt-tunnel`](apps/cli/README.md)           | `wt-tunnel`        | Whoever deploys the server to Fly.io           |
| [`@tafrahq/wt-tunnel-server`](apps/server/README.md) | `wt-tunnel-server` | Whoever runs the server without the image      |
| [`@tafrahq/wt-tunnel-client`](apps/client/README.md) | `wt-tunnel-client` | Every developer, or as a project devDependency |

```sh
npm install --global @tafrahq/wt-tunnel-client   # developers
npm install --global @tafrahq/wt-tunnel          # whoever deploys the server
```

`wt-tunnel` also needs `openssl` to create the root CA. The server image, `ghcr.io/tafrahq/wt-tunnel-server`, is public.

To build from a checkout instead, you need [mise](https://mise.jdx.dev), which installs the pinned Node, pnpm and nub:

```sh
git clone https://github.com/tafrahq/wt-tunnel && cd wt-tunnel
mise install
pnpm install
pnpm --filter @tafrahq/wt-tunnel-client pack --pack-destination ..
npm install --global ../tafrahq-wt-tunnel-client-*.tgz
```

## Documentation

| Path                                       | What it covers                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| [apps/cli](apps/cli/README.md)             | `wt-tunnel`: deploy the server to Fly.io from a deploy file and a server folder.                |
| [apps/server](apps/server/README.md)       | `wt-tunnel-server`: Caddy, frps and the sign-in service under one supervisor; the Docker image. |
| [apps/client](apps/client/README.md)       | `wt-tunnel-client`: give each worktree its URLs.                                                |
| [docs/server-mode.md](docs/server-mode.md) | The design, the server config, the sign-in flow and the deployment.                             |
| [docs/website.md](docs/website.md)         | The website at wt.tafrahq.com and how it is deployed.                                           |
| [packages/contract](packages/contract)     | What the apps agree on: host names, the tunnel port, the server config. Internal, bundled.      |
| [packages/binaries](packages/binaries)     | Downloads pinned, checksum-verified frp and Caddy releases. Internal, bundled.                  |
| [SECURITY.md](SECURITY.md)                 | The threat model, and how to report a vulnerability.                                            |

## FAQ and limitations

**Which platforms are supported?** The client and the server CLI run on Linux and macOS, on amd64 and arm64. Windows is not supported. Any browser on any device can open the URLs once it trusts the root CA.

**Do I need Cloudflare?** No. List a zone as `"provider": "manual"`, create the records `wt-tunnel outputs` prints, and keep Alchemy's state locally with `"state": "local"`. Every record points straight at the server.

**Does any name show up in Certificate Transparency logs?** Only the sign-in host's. Browsers must trust that page before they trust your root, so the server gets it a public certificate from Let's Encrypt each time it starts. Let's Encrypt issues at most five certificates for one name a week; past that, until the week ends, the sign-in host falls back to an untrusted certificate. Avoid restarting or deploying the server more than five times a week.

**What does it cost?** On Fly.io, one shared-CPU Machine with 512 MB running all the time, a dedicated IPv4 address (billed by Fly) and the traffic. At Fly's list prices that is a few dollars a month; see [Fly's pricing](https://fly.io/docs/about/pricing/). The IPv6 address is free. The `wt-tunnel` CLI deploys nothing else that costs money.

**Who can reach my dev servers?** Anyone on the internet can reach the sign-in page, and only the emails and email domains in the server's `allow` list get past it. Every request is checked again, so removing someone takes effect at once. Each worktree's `frpc` holds the shared tunnel token, which lets it publish hosts under the dev domains; see [SECURITY.md](SECURITY.md).

**Which sign-in providers are supported?** Google, GitHub, Microsoft (Entra ID) and Cloudflare Access, which in turn can front Okta, SAML and other identity providers. Set any of them in the server config; with several, the sign-in page lets people choose. [docs/server-mode.md](docs/server-mode.md#server-config) shows how.

**Can two projects use the same worktree name?** Not on the same dev domain at the same time: the server refuses the second worktree's hosts. Give each project its own dev domain, or use distinct worktree names.

## Limitations

wt-tunnel is young (0.x), and some config changes between minor versions are breaking; [CHANGELOG.md](CHANGELOG.md) says what to change. Know these before you adopt it:

- **Fly.io is the only automated deploy target**, and Cloudflare the only DNS provider whose records it creates. Elsewhere you run the image yourself and create the DNS records by hand.
- **The image is linux/amd64 only.** The CLIs run on Linux and macOS (amd64 and arm64); Windows is not supported on the dev machine.
- **HTTP and WebSockets only.** No raw TCP or UDP tunnels.
- **One shared tunnel token.** Everyone who runs a client holds the same token, and anyone with it can publish hosts under your dev domains. There are no per-developer tokens yet; rotate the token when someone leaves.
- **Every device must trust your root CA once.** Browsers and operating systems use the system store, but some tools (Node.js, Python, Java, Docker) keep their own and need it added separately.
- **One server, no high availability.** If the server is down, every URL is down. Dev servers stay on the developer's machine, so a slow uplink is slow for everyone.
- **About five server restarts a week.** The sign-in host gets a Let's Encrypt certificate at each start, and Let's Encrypt allows five a week for one name.
- **`wt-tunnel` deploys through [Alchemy](https://alchemy.run) 2.0, still in beta**, which pins the Effect version the CLIs use.

## Contributing

Bug reports, fixes and ideas are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup and the checks a change must pass. This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). Report security issues privately, as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
