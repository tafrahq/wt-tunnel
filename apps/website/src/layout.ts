/* The skip link, header and footer around every page. */
import { githubUrl, logo, npmUrls, tafraUrl } from './site.ts';
import { Link, wrap } from './views.ts';
import type { H } from './views.ts';

const headerLogoSize = '32';
const footerLogoSize = '24';

const LinkList = (h: H, label: string, links: readonly (readonly [string, string])[]) =>
  h.nav
    .attr('aria-label', label)
    .children(
      h.ul
        .class('flex flex-wrap items-center gap-x-6 gap-y-2')
        .children(...links.map(([href, text]) => h.li(Link(h, href, text)))),
    );

const Logo = (h: H, size: string) => h.img.attrs({ alt: '', height: size, src: logo, width: size });

const headerLinks = [
  [githubUrl, 'GitHub'],
  [npmUrls.cli, 'npm'],
] as const;

const footerLinks = [
  [githubUrl, 'GitHub'],
  [npmUrls.cli, 'npm: wt-tunnel'],
  [npmUrls.client, 'npm: wt-tunnel-client'],
  [tafraUrl, 'Built by Tafra'],
] as const;

const Header = (h: H) =>
  h.header
    .class('border-b border-line')
    .children(
      h.div
        .class(`${wrap} flex h-16 items-center justify-between gap-4`)
        .children(
          h.a
            .class('flex items-center gap-3 text-lg font-bold')
            .attr('href', '/')
            .children(Logo(h, headerLogoSize), 'wt-tunnel'),
          LinkList(h, 'Project links', headerLinks),
        ),
    );

const License = (h: H) =>
  h.p
    .class('flex items-center gap-3 text-muted')
    .children(
      Logo(h, footerLogoSize),
      h.span.children(
        'wt-tunnel is open source under the ',
        Link(h, `${githubUrl}/blob/main/LICENSE`, 'MIT license'),
        '.',
      ),
    );

const Footer = (h: H) =>
  h.footer
    .class('border-t border-line py-12')
    .children(
      h.div
        .class(`${wrap} grid gap-6 md:grid-cols-[1fr_auto] md:items-center`)
        .children(
          License(h),
          LinkList(h, 'Footer', footerLinks),
          h.p.class('text-sm text-muted').children('Copyright (c) 2026 Tafra'),
        ),
    );

/** The page around a `<main>`, which takes the caller's children. */
const Layout = (h: H) =>
  h.main
    .attr('id', 'main')
    .forward((main) =>
      h.div.children(
        h.a.class('skip-link').attr('href', '#main').children('Skip to content'),
        Header(h),
        main,
        Footer(h),
      ),
    );

export { Layout };
