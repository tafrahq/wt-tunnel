/*
 * The words on the page. The commands and the config are copied from the repository README, and
 * test/page.test.ts fails when one of them no longer matches it. In prose, `backticks` mark code.
 */

const installCommands = [
  { command: 'npm install --global @tafrahq/wt-tunnel-client', who: 'Developers' },
  { command: 'npm install --global @tafrahq/wt-tunnel', who: 'Whoever deploys the server' },
] as const;

const serverCommands = `mkdir my-wt-tunnel && cd my-wt-tunnel
wt-tunnel init                      # writes a commented wt-tunnel.deploy.json
$EDITOR wt-tunnel.deploy.json       # Fly app, hosts, dev domains, who may sign in, DNS zones
export FLY_API_TOKEN=... GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=...   # or GOOGLE_*, MICROSOFT_*, CLOUDFLARE_ACCESS_*
wt-tunnel deploy`;

const projectConfig = `{
  "domain": "dev.example.com",
  "server": { "host": "wt-tunnel.example.com" },
  "apps": {
    "root": { "portEnv": "PORT" },
    "api": { "portEnv": "API_PORT" }
  }
}`;

const developerCommands = `export WT_TUNNEL_SERVER_TOKEN=...   # tunnelToken from the server's .server/wt-tunnel-server.json
git worktree add -b feat-x ../myapp-feat-x && cd ../myapp-feat-x
wt-tunnel-client worktree add myapp feat-x
eval "$(wt-tunnel-client env)"      # exports PORT, API_PORT and WT_TUNNEL_HOST
npx vite --host 127.0.0.1 --port "$PORT" --strictPort   # for example`;

const problems = {
  cards: [
    {
      body: 'Every branch lands on `localhost` at some port. Ports clash, and cookies and OAuth redirects leak between branches.',
      title: 'Ports and cookies collide',
    },
    {
      body: 'Showing a branch to a teammate, a phone or a reviewer usually means a public tunnel that anyone with the link can open.',
      title: 'Sharing means a public link',
    },
    {
      body: 'Public certificate authorities log every certificate in Certificate Transparency logs, so a certificate per branch publishes every branch name.',
      title: 'Certificates publish branch names',
    },
  ],
  columns: 'md:grid-cols-3',
  id: 'problem',
  intro:
    'Git worktrees let you run several branches at once, but every dev server still lands on one machine.',
  title: 'Several branches at once, one localhost',
} as const;

const steps = [
  '`*.dev.example.com` points at the server. Caddy answers with a certificate it signs on demand from your root, for hosts under your dev domains only.',
  'Caddy asks the sign-in service about every request. Without a valid session cookie, the browser goes to the sign-in provider and back. The app never sees that cookie.',
  'frps hands the request to the `frpc` that registered that host name, and `frpc` passes it to the app on `127.0.0.1`.',
] as const;

const features = {
  cards: [
    {
      body: 'Run many branches side by side without port juggling. Each app gets its own host name, so cookies, OAuth redirects and CORS work as they do in production.',
      tag: '<app>.<worktree>',
      title: 'One URL per worktree and app',
    },
    {
      body: 'Google, GitHub, Microsoft or Cloudflare Access, whichever you set up. Only the emails and email domains you allow get through, and one sign-in covers every worktree under a dev domain.',
      tag: 'sign-in',
      title: 'Sign-in in front of every URL',
    },
    {
      body: 'Dev hosts get certificates from your own root CA, name-constrained to your dev domains, so a device that trusts it trusts nothing else. Only the sign-in host appears in public logs.',
      tag: 'root CA',
      title: 'No public certificates',
    },
    {
      body: 'Viewers need a browser and the root CA, trusted once. The dev machine needs no root access and opens no port: one `frpc` per worktree dials out to the server.',
      tag: 'frpc',
      title: 'No device agent, no VPN',
    },
    {
      body: 'WebSocket connections go through the tunnel, so Vite hot module reload works.',
      tag: 'WebSocket',
      title: 'WebSockets pass through',
    },
    {
      body: '`wt-tunnel deploy` creates the server on one Fly.io Machine from `wt-tunnel.deploy.json`. It creates the DNS records in Cloudflare, or lists them for you to create.',
      tag: 'fly.io',
      title: 'One config file to deploy',
    },
    {
      body: 'The server is one container with Caddy, frps and the sign-in service. Deploy it with the CLI, or run the public image on any host.',
      tag: 'self-hosted',
      title: 'Self-hosted and small',
    },
    {
      body: 'MIT licensed. Read the code, run it and change it. Bug reports, fixes and ideas are welcome on GitHub.',
      tag: 'MIT',
      title: 'Open source',
    },
  ],
  columns: 'sm:grid-cols-2 lg:grid-cols-4',
  id: 'features',
  intro: 'Each worktree gets its own host names, behind your sign-in, on a server you run.',
  title: 'What you get',
} as const;

export {
  developerCommands,
  features,
  installCommands,
  problems,
  projectConfig,
  serverCommands,
  steps,
};
