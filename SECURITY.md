# Security

## Report a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. If that is not available, email hussein@tafrahq.com. Do not open a public issue, pull request or discussion for it.

Include what you found, how to reproduce it, and the versions of the packages or the image you tested. We aim to acknowledge a report within a week, and to agree on a fix and a disclosure date with you. We will credit you in the advisory unless you ask us not to.

Only the latest release gets security fixes.

## Threat model in brief

wt-tunnel serves dev servers from developer machines to browsers through a server you run. These are the secrets that protect it, and what each one grants.

### The root CA

Each deployment has its own root CA. `wt-tunnel` creates it as an EC P-256 key with critical **name constraints**: it may sign only for the dev domains and the names under them. Caddy issues the dev hosts' certificates from it on demand.

- Trusting the root lets a device accept certificates for names under the dev domains, and nothing else. Browsers and operating systems that enforce name constraints reject a certificate the root signs for any other name, so a leaked key cannot be used to impersonate your bank or your email provider.
- Anyone with `ca.key` can impersonate any dev URL to devices that trust the root. The key lives in the server folder (`.server/ca.key`, readable by its owner only), in a Fly secret, and in the Machine's `/etc/wt-tunnel-server/`. Keep the server folder out of git and back it up in a secret manager.
- If the key leaks, create a new root with `wt-tunnel ca create --force`, deploy, and on every device remove the old root and trust the new one.
- Because no public CA issues these certificates, worktree names never appear in Certificate Transparency logs. The sign-in host is the exception: it gets a public certificate from Let's Encrypt, since a device opens it before it trusts the root.

### The tunnel token

Every `frpc` presents one shared token, `tunnelToken`, to frps. Developers keep it in `WT_TUNNEL_SERVER_TOKEN`; wt-tunnel never writes it to disk on the dev machine.

- With the token, a client can publish HTTP hosts under the dev domains that no other client holds. It cannot publish other names, TCP or UDP ports: the server admits only `http` proxies whose hosts sit under a configured domain.
- Requests reach a published host only after the sign-in check, so the token alone does not expose anyone's app to the internet.
- Signed-in visitors' requests to a host reach whoever published it, with their other cookies. The server removes the session cookie `wt_session`, which is valid on every host of its dev domain, before a request reaches any app, so a published host cannot take a visitor's session. It can still show signed-in visitors whatever it likes under a trusted name, and its pages run on the same site as every other worktree, so the visitor's browser sends them requests it would trust from any app under your domain. **Give the token only to people you would also put in `allow`**, and rotate it (edit `tunnelToken` in the server folder, deploy, and share the new one) when someone leaves.

### Sign-in

- The sign-in service accepts an account whose provider reports its email as verified, and whose email matches `allow` (an email, or an email domain). Google reports it from its ID token, GitHub from the account's verified emails, and Microsoft from the `verified_primary_email` claim. Cloudflare Access emails count as verified, because Access authenticated them through your team's identity providers; `allow` is only as strong as the providers you set up there. It re-checks `allow` on every request, so removing someone takes effect at once.
- Sessions are HMAC-signed cookies keyed by `authSecret`, valid for seven days, and scoped to one dev domain. Anyone with `authSecret` can mint a session for any email. Rotating it signs everyone out.
- `rd` redirects are accepted only to `https` URLs without a port under a configured dev domain, so the sign-in flow cannot be used as an open redirect.

### What is out of scope

- The apps behind the tunnel. They run as you wrote them, with requests from signed-in users of your `allow` list.
- The security of the dev machine, of Fly.io and of the sign-in providers' accounts.
- Clients that ignore name constraints. Every current major browser and operating system enforces them.
