/* The view functions the page's sections share. */
import type { Html } from '@effect/ui/html';

import { installCommands } from './content.ts';
import { CopyButton } from './copy-button.ts';

type H = Html.H<never>;

const wrap = 'mx-auto w-full max-w-[1200px] px-6 md:px-12';
const lede = 'mt-4 max-w-[68ch] text-lg text-muted';
const prose = 'mt-3 max-w-[72ch] text-muted';

const codeSpan = /^`(?<code>[^`]*)`$/u;

/** Text with `backticks` around code, as inline nodes. */
const Inline = (h: H, text: string) =>
  text.split(/(?<span>`[^`]*`)/u).map((part) => {
    const code = codeSpan.exec(part)?.groups?.code;
    return code === undefined ? part : h.code(code);
  });

const Paragraph = (h: H, className: string, text: string) =>
  h.p.class(className).children(...Inline(h, text));

const Link = (h: H, href: string, text: string) =>
  h.a.class('link').attr('href', href).children(text);

/** A section with its heading and lede. The caller's children go under them. */
const Section = (
  h: H,
  section: { readonly id: string; readonly intro: string; readonly title: string },
) =>
  h.div.forward((content) =>
    h.section
      .class('border-t border-line py-16 md:py-24')
      .attrs({ 'aria-labelledby': `${section.id}-title`, id: section.id })
      .children(
        h.div
          .class(wrap)
          .children(
            h.h2
              .class('text-2xl font-bold tracking-tight md:text-3xl')
              .attr('id', `${section.id}-title`)
              .children(section.title),
            Paragraph(h, lede, section.intro),
            content,
          ),
      ),
  );

const Card = (
  h: H,
  card: { readonly body: string; readonly tag?: string; readonly title: string },
) =>
  h.li
    .class('card')
    .children(
      card.tag !== undefined && h.p.class('tag mb-3').children(card.tag),
      h.h3.class('card-title').children(card.title),
      Paragraph(h, 'mt-2 text-muted', card.body),
    );

/** A code block that scrolls sideways on narrow screens, with a copy button. */
const CodeBlock = (
  h: H,
  block: { readonly code: string; readonly key: string; readonly label: string },
) =>
  h.div.class('code-block').children(
    h.pre
      .attrs({ 'aria-label': block.label, role: 'region', tabindex: '0' })
      .children(h.code(block.code)),
    CopyButton(h, {
      key: block.key,
      props: { label: `Copy ${block.label.toLowerCase()}`, text: block.code },
    }),
  );

/**
 * The install commands, each with a copy button. `key` tells the hero's copy from the quick
 * start's.
 */
const InstallList = (h: H, key: string) =>
  h.ul
    .class('grid gap-3')
    .attr('aria-label', 'Install commands')
    .children(
      ...installCommands.map(({ command, who }, index) =>
        h.li.class('install-row').children(
          h.span.class('install-who').children(who),
          h.div.class('install-line').children(
            h.code
              .class('install-command')
              .children(h.span.class('prompt').attr('aria-hidden', 'true').children('$ '), command),
            CopyButton(h, {
              key: `${key}-${String(index)}`,
              props: { label: `Copy the install command for ${who.toLowerCase()}`, text: command },
            }),
          ),
        ),
      ),
    );

export type { H };
export { Card, CodeBlock, InstallList, Inline, Link, Paragraph, Section, lede, prose, wrap };
