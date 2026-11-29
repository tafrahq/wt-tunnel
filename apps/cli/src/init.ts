import { Effect, FileSystem, Path } from 'effect';

import { refuseExisting } from './ca.ts';
import { defaults, deployFileName } from './config.ts';
import { providerSteps } from './providers.ts';

/** Marks every value `init` cannot guess; each one fails decoding until the user replaces it. */
const placeholder = 'REPLACE_ME';

const serverDirLine = `${defaults.serverDir}/`;

/**
 * The server folder holds the server's secrets, and `.alchemy/` holds Alchemy's local state and
 * logs, which may record what the stack sent to Fly. Neither belongs in git.
 */
const ignoreLines = [serverDirLine, '.alchemy/'];

const starterConfig = `// Where and how wt-tunnel runs. What the server does lives in ${defaults.serverDir}/, which the
// first \`wt-tunnel deploy\` creates.
{
  // Where the server runs. "flyio", the only provider for now: your Fly.io organization slug
  // (\`fly orgs list\`), a name for the new app (Fly app names are global), and a region
  // (\`fly platform regions\`). memoryMb is optional (default ${String(defaults.memoryMb)}).
  "server": { "provider": "flyio", "org": "personal", "app": "${placeholder}", "region": "ams" },

  // The name tunnel clients connect to: server.host in each wt-tunnel.json. New roots are named
  // after it.
  "tunnelHost": "wt-tunnel.example.com",

  // The sign-in host, shared by every dev domain and outside all of them. Devices open its /ca page
  // to trust the root, and each sign-in provider redirects to it.
  "authHost": "auth-wt-tunnel.example.com",

  // The first deploy creates ${defaults.serverDir}/ from these. After that, ${defaults.serverDir}/wt-tunnel-server.json
  // decides what the server does. Keep them as a record: a deploy warns when they differ from it,
  // and \`wt-tunnel deploy --force\` copies domains and allow into it.
  //   domains: the dev domains. Worktree URLs are https://<app>.<worktree>.<domain>, and a new root
  //     may sign only for these and the names under them.
  //   allow: who may sign in, by email and by email domain. At least one.
  //   ca (optional): "cert" and "key" use an existing root (paths relative to this file), and
  //     "name" labels a new one, wt-tunnel root (<name>). Default name: the tunnel host.
  "domains": ["dev.example.com"],
  "allow": { "emails": ["you@example.com"], "emailDomains": [] },

  // Who creates the DNS records, one entry per zone: *.<domain> for each dev domain, the tunnel host
  // and the sign-in host. Each record goes in the most specific zone its name sits in, and every
  // name must sit in one.
  //   "cloudflare": the stack creates the records. zoneId is on the zone's Overview page.
  //   "manual": you create them; \`wt-tunnel outputs\` lists them.
  // One CLOUDFLARE_API_TOKEN serves every Cloudflare zone listed. A user API token (My Profile,
  // API Tokens) can cover zones in several accounts.
  "dns": [{ "provider": "cloudflare", "zone": "example.com", "zoneId": "${placeholder}" }],

  // Where Alchemy records what it created. { "provider": "cloudflare", "accountId": "..." }: a
  // state store Worker in that Cloudflare account, usable from any machine: the account's default
  // alchemy-state-store, or alchemy-state-store-<name> with "name". "local": .alchemy/
  // next to this file, which is git-ignored; back it up, because updating or destroying the
  // deployment needs it. Without Cloudflare, use "manual" dns entries and "local" state.
  "state": { "provider": "cloudflare", "accountId": "${placeholder}" }

  // Optional: "image" (default: the server release that matches this CLI's version), "serverDir"
  // (default "${defaults.serverDir}"), and "stack" and "stage", Alchemy's names for the deployment
  // (default "${defaults.stack}" and "${defaults.stage}").
}
`;

const nextSteps = (
  file: string,
) => `Wrote ${file}, and ${ignoreLines.join(' and ')} to .gitignore. Next:

1. Edit it: replace each ${placeholder} and the example names.
2. Export these secrets (from a secret manager, never from a committed file):
     FLY_API_TOKEN           fly tokens create org <org>
     CLOUDFLARE_API_TOKEN    with a "cloudflare" dns entry or state: one Cloudflare user API token
                             with Zone > DNS > Edit on every Cloudflare zone in "dns", even zones
                             in different accounts. With Cloudflare state it also needs Workers
                             Scripts Edit, Account Settings Edit, Secrets Store Edit and Workers
                             Tail Read on the state's account.
     CLOUDFLARE_ACCOUNT_ID   only with a "cloudflare" dns entry and "state": "local": the account
                             of any of those zones. Otherwise the CLI sets it from state.accountId.
3. Create an OAuth client with one or more sign-in providers, and export its variables for the
   first deploy (GOOGLE_*, GITHUB_*, MICROSOFT_* or CLOUDFLARE_ACCESS_*):
${providerSteps()
  .split('\n')
  .map((line) => `     - ${line}`)
  .join('\n')}
4. wt-tunnel deploy
   The first deploy creates ${serverDirLine} (the server config, a new root CA, and generated tokens),
   then deploys. It holds secrets: back it up, and never commit it. Later deploys upload it as it
   is; edit it and deploy again to change what the server does.
`;

/** Adds each of `ignoreLines` that `dir`'s .gitignore does not list yet, creating the file. */
const ignoreServerDir = (dir: string) =>
  Effect.gen(function* ignore() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(dir, '.gitignore');
    const current = (yield* fs.exists(file).pipe(Effect.orDie))
      ? yield* fs.readFileString(file).pipe(Effect.orDie)
      : '';
    const listed = new Set(current.split('\n').map((line) => line.trim()));
    const missing = ignoreLines.filter((line) => !listed.has(line));
    if (missing.length > 0) {
      const separator = current === '' || current.endsWith('\n') ? '' : '\n';
      yield* fs
        .writeFileString(
          file,
          `${current}${separator}${missing.map((line) => `${line}\n`).join('')}`,
        )
        .pipe(Effect.orDie);
    }
  });

/** Writes the starter deploy file into `dir` and returns what to do next. Never overwrites it. */
const writeStarterConfig = (dir: string) =>
  Effect.gen(function* init() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(dir, deployFileName);
    yield* refuseExisting(file, 'edit it, or delete it to start over');
    yield* fs.writeFileString(file, starterConfig, { flag: 'wx' }).pipe(Effect.orDie);
    yield* ignoreServerDir(dir);
    return nextSteps(file);
  });

export { placeholder, writeStarterConfig };
