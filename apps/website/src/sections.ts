/* The sections of the page, top to bottom. */
import { developerCommands, projectConfig, serverCommands, steps } from './content.ts';
import type { features, problems } from './content.ts';
import { Diagram } from './diagram.ts';
import { demo, githubUrl } from './site.ts';
import {
  Card,
  CodeBlock,
  Inline,
  InstallList,
  Link,
  Paragraph,
  Section,
  prose,
  wrap,
} from './views.ts';
import type { H } from './views.ts';

const exampleUrls = [
  ['feat-x', 'https://feat-x.dev.example.com', 'https://api.feat-x.dev.example.com'],
  ['fix-login', 'https://fix-login.dev.example.com', 'https://api.fix-login.dev.example.com'],
] as const;

const HeroUrls = (h: H) =>
  h.figure
    .class('panel min-w-0')
    .children(
      h.figcaption.class('text-sm font-semibold text-muted').children('Two worktrees, four apps'),
      h.dl
        .class('mt-4 grid gap-4')
        .children(
          ...exampleUrls.map(([worktree, ...urls]) =>
            h.div.children(
              h.dt.class('tag').children(worktree),
              ...urls.map((url) => h.dd.class('url').children(url)),
            ),
          ),
        ),
      Paragraph(
        h,
        'mt-4 text-sm text-muted',
        'Every app listens on `127.0.0.1`. No ports in the URLs.',
      ),
    );

const Hero = (h: H) =>
  h.section
    .attr('aria-labelledby', 'hero-title')
    .children(
      h.div
        .class(
          `${wrap} grid gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center`,
        )
        .children(
          h.div
            .class('min-w-0')
            .children(
              h.p.class('tag').children('Open source, MIT licensed'),
              h.h1
                .class('mt-4 text-4xl font-extrabold tracking-tight text-balance md:text-6xl')
                .attr('id', 'hero-title')
                .children('Private HTTPS URLs for every git worktree'),
              Paragraph(
                h,
                'mt-6 max-w-[60ch] text-lg text-muted md:text-xl',
                "Each worktree's dev servers get their own addresses, such as `https://api.feat-x.dev.example.com`, behind a sign-in that only the people you allow can pass. Traffic goes through a tunnel server you run yourself.",
              ),
              h.div.class('mt-8').children(InstallList(h, 'hero-install')),
              h.div
                .class('mt-8 flex flex-wrap gap-3')
                .children(
                  h.a
                    .class('button button-primary')
                    .attr('href', githubUrl)
                    .children('View on GitHub'),
                  h.a
                    .class('button button-secondary')
                    .attr('href', '#quick-start')
                    .children('Quick start'),
                ),
              h.p
                .class('mt-6 text-sm text-muted')
                .children(
                  'Needs Node.js 26 or later. The CLIs run on Linux and macOS; any browser that trusts your root CA can open the URLs.',
                ),
            ),
          HeroUrls(h),
        ),
    );

/** A section of cards: the problem, and the features. */
const CardSection = (h: H, section: typeof features | typeof problems) =>
  Section(h, section).children(
    h.ul
      .class(`mt-10 grid gap-6 ${section.columns}`)
      .children(...section.cards.map((card) => Card(h, card))),
  );

const hostNames = [
  {
    example: 'api.feat-x.dev.example.com',
    pattern: '<app>.<worktree>.<domain>',
    what: 'Every app',
  },
  {
    example: 'feat-x.dev.example.com',
    pattern: '<worktree>.<domain>',
    what: 'The app named `root`',
  },
] as const;

const HowItWorks = (h: H) =>
  Section(h, {
    id: 'how-it-works',
    intro:
      'The server is one container with Caddy, frps and a sign-in service. Each worktree runs one `frpc` that dials out to it, so the dev machine opens no port.',
    title: 'How it works',
  }).children(
    Diagram(h),
    h.div
      .class('mt-10 grid gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]')
      .children(
        h.ol.class('steps').children(...steps.map((step) => h.li(...Inline(h, step)))),
        h.div
          .class('card')
          .children(
            h.h3.class('card-title').children('Host names'),
            h.dl
              .class('mt-4 grid gap-4')
              .children(
                ...hostNames.map(({ example, pattern, what }) =>
                  h.div.children(
                    h.dt(h.code(pattern)),
                    h.dd
                      .class('mt-1 text-muted')
                      .children(...Inline(h, `${what}, for example \`${example}\``)),
                  ),
                ),
              ),
          ),
      ),
  );

const Step = (h: H, title: string) =>
  h.div.forward((content) =>
    h.li.class('qs-step').children(h.h3.class('card-title').children(title), content),
  );

const InstallStep = (h: H) =>
  Step(h, 'Install the CLIs you need').children(
    Paragraph(
      h,
      prose,
      'The three CLIs are published to npm under `@tafrahq`. They need Node.js 26 or later, on Linux or macOS.',
    ),
    h.div.class('mt-4').children(InstallList(h, 'quick-start-install')),
  );

const ServerStep = (h: H) =>
  Step(h, 'Run a server').children(
    Paragraph(
      h,
      prose,
      'You need a domain whose DNS you control, a Fly.io account, an OAuth client with at least one sign-in provider (Google, GitHub, Microsoft or Cloudflare Access), Node.js 26 or later, and `openssl`.',
    ),
    CodeBlock(h, { code: serverCommands, key: 'server', label: 'The server commands' }),
    Paragraph(
      h,
      prose,
      'The first deploy creates `.server/`, which holds the server config, a new root CA and generated secrets. Back it up and never commit it. Then open `https://auth-wt-tunnel.example.com/ca` on each device to trust the root.',
    ),
  );

const ProjectStep = (h: H) =>
  Step(h, 'Add wt-tunnel to a project').children(
    Paragraph(h, prose, 'Commit a `wt-tunnel.json` at the repository root:'),
    CodeBlock(h, { code: projectConfig, key: 'project', label: 'The project config' }),
    Paragraph(
      h,
      prose,
      "The app labelled `root` gets `https://<worktree>.dev.example.com`, and every other app gets `https://<app>.<worktree>.dev.example.com`. Dev servers must listen on `127.0.0.1` at the port in their variable. Vite also needs `server.allowedHosts: ['.dev.example.com']`.",
    ),
  );

const DeveloperStep = (h: H) =>
  Step(h, 'Set up as a developer').children(
    CodeBlock(h, { code: developerCommands, key: 'developer', label: 'The developer commands' }),
    Paragraph(
      h,
      prose,
      "Trust the root CA once per device, from the server's `/ca` page. `wt-tunnel-client worktree remove` stops the tunnel and releases the ports.",
    ),
  );

const QuickStart = (h: H) =>
  Section(h, {
    id: 'quick-start',
    intro:
      'There are three roles. One person runs the server for a team, a repository adds a config file, and each developer installs the client.',
    title: 'Quick start',
  }).children(
    h.ol
      .class('mt-10 grid grid-cols-1 gap-12')
      .children(InstallStep(h), ServerStep(h), ProjectStep(h), DeveloperStep(h)),
    h.p
      .class('mt-12')
      .children(Link(h, `${githubUrl}#readme`, 'Read the full documentation on GitHub')),
  );

const Demo = (h: H) =>
  Section(h, {
    id: 'demo',
    intro:
      'Real output, with the server on the same machine and example.com names. A real setup deploys the server with `wt-tunnel deploy`.',
    title: 'See it run',
  }).children(
    h.picture.class('demo mt-10 block').children(
      h.source.attrs({ media: '(prefers-reduced-motion: reduce)', srcset: demo.still }),
      h.img.attrs({
        alt: demo.alt,
        decoding: 'async',
        height: String(demo.height),
        loading: 'lazy',
        src: demo.src,
        width: String(demo.width),
      }),
    ),
  );

export { CardSection, Demo, Hero, HowItWorks, QuickStart };
