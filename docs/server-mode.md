# How wt-tunnel works

wt-tunnel serves each worktree through a tunnel server you run yourself. Any browser can open a worktree URL after signing in with Google, GitHub, Microsoft or Cloudflare Access. No device agent is needed, and the dev machine needs no root access and opens no port.

```
browser  https://app.feat-x.dev.example.com
  DNS    *.dev.example.com  A/AAAA → server IP   (DNS only, not proxied)
server   (one Fly Machine running the image, or any host running wt-tunnel-server)
  Caddy  :443  TLS with a certificate from the deployment's own CA
         /_wt/*            → auth service
         everything else   → forward_auth to the auth service, then frps vhost
  frps   :7000 public at wt-tunnel.example.com, tunnel clients connect here (token auth, TLS)
         vhost HTTP on 127.0.0.1:8080, routes by Host to the right frpc
  auth   127.0.0.1:4000, Better Auth with the configured sign-in providers, no database
dev machine
  frpc   one per worktree, started by `wt-tunnel-client up`
         app.feat-x.dev.example.com → http://127.0.0.1:<APP_PORT>
```

The sign-in page lives at `auth-wt-tunnel.example.com`, outside the dev domains. Every dev domain uses that one sign-in host, and it is where a new device downloads the root before it trusts it, so it needs a certificate browsers already trust. Caddy gets one from Let's Encrypt over ACME when it starts. Caddy keeps no state across restarts, so each start requests a new certificate. Let's Encrypt allows five certificates for the same name in a week, so more than five restarts or deploys in a week fall back to Caddy's internal CA until the limit resets. The same fallback serves a server the internet cannot reach, such as one run locally. This name is the one that appears in Certificate Transparency logs; no worktree name does.

## Why these pieces

- **Fly.io** passes raw TCP to the Machine on a dedicated IPv4, so Caddy can present certificates from the deployment's own CA. Shared IPv4 and Railway both end TLS themselves, which rules them out.
- **Own CA, no public certificates.** Public certificates appear in Certificate Transparency logs, which would publish every worktree name. The root is name-constrained to the dev domains, so a device that trusts it trusts nothing else.
- **frp** provides authenticated tunnel clients, HTTP vhost routing by Host, and WebSocket support (for Vite HMR) out of the box.
- **Better Auth without a database.** The session is an encrypted cookie, so the server needs no volume and holds no state that matters across restarts.

## Server config

`wt-tunnel-server start`, which the image runs, reads one JSON file, `wt-tunnel-server.json`, next to the root CA's files. `--config` names the file or its directory. Without it, the server reads the same JSON from the environment variable `WT_TUNNEL_SERVER_CONFIG`, and without that, `./wt-tunnel-server.json`. `wt-tunnel deploy` writes the three files into the server folder, `.server/`, and on Fly the Machine finds them in `/etc/wt-tunnel-server/`.

```json
{
  "allow": { "emails": ["someone@example.com"], "emailDomains": ["example.com"] },
  "authHost": "auth-wt-tunnel.example.com",
  "authSecret": "...",
  "ca": { "cert": "ca.crt", "key": "ca.key" },
  "domains": ["dev.example.com"],
  "providers": {
    "google": { "clientId": "...", "clientSecret": "..." },
    "github": { "clientId": "...", "clientSecret": "..." },
    "microsoft": { "clientId": "...", "clientSecret": "...", "tenantId": "..." },
    "cloudflare": {
      "clientId": "...",
      "clientSecret": "...",
      "teamDomain": "acme.cloudflareaccess.com"
    }
  },
  "tunnelToken": "..."
}
```

- `domains`: the dev domains. A host is served when it equals a domain or ends with `.<domain>`.
- `allow`: who may sign in. An email passes if it is listed or its domain is listed. The provider must report the email as verified.
- `providers`: where people sign in. Set at least one. With one, `/login` goes straight to it; with several, it shows a page to choose. Each provider's redirect URI is `https://<authHost>/api/auth/callback/<provider>`.
  - `google`: an OAuth client ID of type Web application, from the Google Cloud console.
  - `github`: an OAuth app, from GitHub's Developer settings. The email must be a verified email of the account.
  - `microsoft`: an app registration in Microsoft Entra ID. `tenantId` limits sign-in to one tenant (default `common`, any Microsoft account). Add the optional ID token claim `verified_primary_email` under Token configuration; without it, no email counts as verified.
  - `cloudflare`: a Cloudflare Access SaaS application with OIDC, in the Zero Trust team at `teamDomain`. Access signs people in through the identity providers the team set up, so its emails count as verified.
- `authHost`: the sign-in host. It must sit outside every dev domain, whose names belong to worktrees.
- `tunnelToken`: shared secret that frpc presents to frps, at least 16 characters.
- `authSecret`: at least 32 random bytes. It keys Better Auth and the dev-domain session cookie.
- `ca`: the name-constrained root's PEM certificate and private key, as file names relative to the config file (relative to the current directory when the config comes from the environment). Its name constraints must cover every domain. `wt-tunnel deploy` creates one when it creates the folder, and `wt-tunnel ca create` creates one ahead of it.

## Sign-in flow

1. The browser asks for `https://app.feat-x.dev.example.com/`. Caddy asks the auth service `/_wt/verify`.
2. Without a valid `wt_session` cookie for that dev domain, the auth service redirects navigations to `https://auth-wt-tunnel.example.com/login?rd=<original URL>`, and answers other requests (XHR, POST, WebSocket upgrades) with 401. `rd` must be an https URL without an explicit port, under a configured domain.
3. `/login` starts the sign-in through Better Auth, with the only provider configured or the one the user picks. The provider returns to `/api/auth/callback/<provider>`, and Better Auth lands on `/login/finish?rd=`. The Better Auth session lives on `auth-wt-tunnel.example.com` only, in an encrypted cookie.
4. If the email passes `allow`, `/login/finish` creates a one-time code (random, single use, 60 seconds, kept in memory) and redirects to `https://<rd host>/_wt/callback?code=<code>`. Otherwise it shows a 403 page.
5. `/_wt/callback` exchanges the code, sets `wt_session` on `Domain=<dev domain>` (HttpOnly, Secure, SameSite=Lax, 7 days), and redirects to `rd`. The cookie is `base64url(email).expiry.base64url(HMAC-SHA256(authSecret, "wt_session|" + domain + "|" + base64url(email) + "|" + expiry))`, so verifying needs no storage, and a cookie from one dev domain is useless on another. Every check re-applies `allow`, so removing someone takes effect at once.
6. `/_wt/logout` clears the cookie and redirects to `/logout` on the sign-in host, which ends the Better Auth session too. Otherwise the next visit would sign straight back in.

Signing in once covers every worktree under that dev domain.

The app never sees `wt_session`. When the check passes, the auth service hands Caddy the request's other cookies, and Caddy replaces the request's `Cookie` header with them, or removes it when none are left. A session cookie is valid on every host of its dev domain, so an app that saw it could act as its visitors on every other worktree.

Two more endpoints answer only on `127.0.0.1:4000`, so no public host reaches them. Caddy's on-demand TLS calls `/ask` before it issues a certificate, so hosts outside the configured domains fail the TLS handshake. frps calls `/frps/new-proxy` for every proxy a client registers and admits only `http` proxies whose hosts are all under a configured domain. frps's own `allowPorts` cannot express "no ports", because an empty list allows every port.

## Client config

`wt-tunnel.json` names the server that every worktree of the repository uses.

```json
{
  "domain": "dev.example.com",
  "server": { "host": "wt-tunnel.example.com" },
  "apps": { "root": { "portEnv": "PORT" } }
}
```

- `server.host`: the server's host name (an IP address also works). `server.port` defaults to 7000.
- The token comes from `WT_TUNNEL_SERVER_TOKEN`, never from the file.
- `up` reserves ports, writes `.wt-tunnel/frpc.toml` with one `http` proxy per routed app (custom domain = the app's host name, `<app>.<worktree>.<domain>`, or `<worktree>.<domain>` for the app labelled `root`), and starts `frpc`. frpc logs in as `<project>.<worktree>`, and frps names each proxy `<project>.<worktree>.<app>`. The token reaches frpc through the environment (`{{ .Envs.WT_TUNNEL_SERVER_TOKEN }}`), so it is never written to disk.
- `frpc` is downloaded on first use for the platform (frp v0.71.1, checked against pinned SHA-256 sums) into the user cache. `WT_TUNNEL_FRPC` overrides the binary.
- After starting frpc, `up` waits until the server has accepted every host. A host the server refuses, for example because another worktree already serves it, fails `up` with the host and the reason.
- `remove` stops frpc and releases the ports.

## Deployment

A release builds the image, and `wt-tunnel` deploys it with your config.

1. Pushing the tag `vX.Y.Z` runs the release workflow. It packs the three packages at that version and stages them on npm, where a maintainer approves them with 2FA. It also builds `docker/Dockerfile` for linux/amd64 and pushes `ghcr.io/tafrahq/wt-tunnel-server:X.Y.Z`. The image installs the packed `@tafrahq/wt-tunnel-server` that was staged and starts it with the Caddy and frps it ships. [CONTRIBUTING.md](../CONTRIBUTING.md#releasing) describes releasing, and what a fork changes to publish under its own scope.
2. You run `wt-tunnel deploy` in a directory that holds your `wt-tunnel.deploy.json`, with `FLY_API_TOKEN` (and `CLOUDFLARE_API_TOKEN` for Cloudflare DNS or state) in the environment. The first deploy creates the server folder, `.server/`, from the deploy file, prompts and the environment. It deploys the image of its own version, or the `image` the deploy file names.

The `wt-tunnel` CLI checks the deploy file, the environment and the server folder: the server's own schema, the root's files, its name constraints and key, and the DNS zones. It never rewrites the folder. It then runs the Alchemy stack that ships in its package. The stack creates:

- the Fly app, with a dedicated IPv4 (billed) and an IPv6 (free);
- one Fly secret per file in the server folder, holding its content in base64;
- one Machine (shared-cpu-1x, 512 MB by default) running the image with `--config /etc/wt-tunnel-server/wt-tunnel-server.json` appended to its entrypoint, with raw TCP services on 443, 80 and 7000 (no Fly handlers, so Fly never ends TLS). Fly writes each file of the folder to `/etc/wt-tunnel-server/` from its secret. The Machine's environment carries each secret's digest, so a change to any file rolls it;
- the DNS records: `*.<domain>`, the tunnel host and `<authHost>`, A/AAAA, DNS only. `"dns"` lists one entry per zone, and each record goes in the most specific zone its name sits in. The stack creates the records in `cloudflare` zones. For `manual` zones, `wt-tunnel outputs` lists the records to create. One Cloudflare API token must be able to edit every Cloudflare zone listed.

Alchemy keeps its state in a Cloudflare account's state store (`"state": { "provider": "cloudflare", "accountId": "..." }`, with an optional `"name"` to pick a store other than the account's default) or in `.alchemy/` next to the deploy file (`"state": "local"`). [apps/cli/README.md](../apps/cli/README.md) walks through a deployment.

Each device that opens the URLs must trust the deployment's `ca.crt` once. A root `wt-tunnel` makes is named `wt-tunnel root (<tunnelHost>)`; the name is only a label. It is name-constrained to the dev domains, so it can vouch for nothing else. The sign-in service serves it at `https://<authHost>/ca`, a public page with the fingerprint, a download, an Apple profile at `/ca.mobileconfig`, and per-platform trust steps. `wt-tunnel outputs` prints the address.
