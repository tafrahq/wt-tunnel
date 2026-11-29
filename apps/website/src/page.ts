import { Html } from '@effect/ui/html';
import { Schema } from 'effect';

import { features, problems } from './content.ts';
import { Layout } from './layout.ts';
import { CardSection, Demo, Hero, HowItWorks, QuickStart } from './sections.ts';
import { Paragraph, lede, wrap } from './views.ts';

/** A page component with no state: it only draws. */
const staticPage = <Name extends string>(name: Name) =>
  Html.component({ message: Schema.Never, model: Schema.Struct({}), name });

const noState = { init: () => ({}), update: {} } as const;

/** The whole site: one page, prerendered by src/entry.server.ts and hydrated by src/main.ts. */
const Page = staticPage('Page').make({
  ...noState,
  view: (h) =>
    Layout(h).children(
      Hero(h),
      CardSection(h, problems),
      HowItWorks(h),
      CardSection(h, features),
      QuickStart(h),
      Demo(h),
    ),
});

/** 404.html, which Cloudflare serves for any path but `/`. It has nothing to hydrate. */
const NotFound = staticPage('NotFound').make({
  ...noState,
  view: (h) =>
    Layout(h).children(
      h.section
        .class(`${wrap} py-24`)
        .attr('aria-labelledby', 'not-found-title')
        .children(
          h.h1
            .class('text-4xl font-extrabold tracking-tight')
            .attr('id', 'not-found-title')
            .children('Page not found'),
          Paragraph(h, lede, 'There is nothing at this address.'),
          h.p
            .class('mt-8')
            .children(
              h.a.class('button button-primary').attr('href', '/').children('Go to the home page'),
            ),
        ),
    ),
});

export { NotFound, Page };
