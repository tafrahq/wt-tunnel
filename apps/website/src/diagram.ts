import type { Html } from '@effect/ui/html';

// The request path, drawn twice: wide for desktop, tall for phones. CSS shows one of them. Both are
// One image to screen readers, labelled by the figure's caption.

type Box = readonly [
  x: number,
  y: number,
  width: number,
  height: number,
  kind: 'group' | 'node' | 'accent',
];
type Label = readonly [
  x: number,
  y: number,
  text: string,
  kind: 'title' | 'small' | 'mono' | 'muted' | 'group-label' | 'edge',
  anchor?: 'start' | 'middle' | 'end',
];
type Arrow = readonly [x1: number, y1: number, x2: number, y2: number];

interface Layout {
  readonly className: string;
  readonly viewBox: string;
  readonly boxes: readonly Box[];
  readonly labels: readonly Label[];
  readonly arrows: readonly Arrow[];
}

const wide: Layout = {
  arrows: [
    [202, 155, 264, 155],
    [452, 155, 484, 155],
    [652, 155, 754, 155],
    [912, 155, 944, 155],
  ],
  boxes: [
    [250, 20, 420, 260, 'group'],
    [740, 20, 370, 260, 'group'],
    [10, 100, 190, 110, 'node'],
    [270, 72, 180, 186, 'accent'],
    [490, 100, 160, 110, 'node'],
    [760, 100, 150, 110, 'accent'],
    [950, 100, 140, 110, 'node'],
  ],
  className: 'diagram-wide',
  labels: [
    [270, 50, 'Tunnel server', 'group-label', 'start'],
    [650, 50, 'Fly.io or any host', 'muted', 'end'],
    [760, 50, 'Dev machine', 'group-label', 'start'],
    [1090, 50, 'worktree feat-x', 'muted', 'end'],
    [105, 140, 'Browser', 'title'],
    [105, 166, 'app.feat-x.', 'mono'],
    [105, 186, 'dev.example.com', 'mono'],
    [360, 112, 'Caddy', 'title'],
    [360, 142, 'TLS from your', 'small'],
    [360, 162, 'own root CA', 'small'],
    [360, 196, 'asks the', 'small'],
    [360, 216, 'sign-in service', 'small'],
    [570, 142, 'frps', 'title'],
    [570, 170, 'routes by', 'small'],
    [570, 190, 'host name', 'small'],
    [835, 142, 'frpc', 'title'],
    [835, 170, 'one per', 'small'],
    [835, 190, 'worktree', 'small'],
    [1020, 142, 'Your app', 'title'],
    [1020, 170, '127.0.0.1', 'mono'],
    [1020, 190, ':4123', 'mono'],
    [233, 143, 'HTTPS', 'edge'],
    [703, 143, 'tunnel', 'edge'],
    [703, 180, 'dialed out', 'edge'],
    [703, 198, 'by frpc', 'edge'],
  ],
  viewBox: '0 0 1120 300',
};

const narrow: Layout = {
  arrows: [
    [170, 82, 170, 122],
    [170, 254, 170, 276],
    [170, 366, 170, 420],
    [170, 530, 170, 552],
  ],
  boxes: [
    [40, 10, 260, 70, 'node'],
    [10, 128, 320, 236, 'group'],
    [40, 168, 260, 84, 'accent'],
    [40, 282, 260, 66, 'node'],
    [10, 426, 320, 204, 'group'],
    [40, 466, 260, 62, 'accent'],
    [40, 558, 260, 62, 'node'],
  ],
  className: 'diagram-narrow',
  labels: [
    [170, 40, 'Browser', 'title'],
    [170, 64, 'app.feat-x.dev.example.com', 'mono'],
    [182, 107, 'HTTPS', 'edge', 'start'],
    [26, 154, 'Tunnel server', 'group-label', 'start'],
    [314, 154, 'Fly.io or any host', 'muted', 'end'],
    [170, 196, 'Caddy', 'title'],
    [170, 218, 'TLS from your own root CA', 'small'],
    [170, 238, 'asks the sign-in service', 'small'],
    [170, 310, 'frps', 'title'],
    [170, 332, 'routes by host name', 'small'],
    [182, 390, 'tunnel, dialed out', 'edge', 'start'],
    [182, 408, 'by frpc', 'edge', 'start'],
    [26, 452, 'Dev machine', 'group-label', 'start'],
    [314, 452, 'worktree feat-x', 'muted', 'end'],
    [170, 493, 'frpc', 'title'],
    [170, 515, 'one per worktree', 'small'],
    [170, 585, 'Your app', 'title'],
    [170, 607, '127.0.0.1:4123', 'mono'],
  ],
  viewBox: '0 0 340 640',
};

const ArrowHead = <Message>(h: Html.H<Message>, id: string) =>
  h.defs.children(
    h.marker
      .attrs({
        id,
        markerHeight: '7',
        markerWidth: '7',
        orient: 'auto-start-reverse',
        refX: '8',
        refY: '5',
        viewBox: '0 0 10 10',
      })
      .children(h.path.attrs({ class: 'd-arrowhead', d: 'M0 0L10 5L0 10z' })),
  );

const Drawing = <Message>(h: Html.H<Message>, layout: Layout, labelledBy: string) => {
  const marker = `${layout.className}-arrow`;
  return h.svg
    .class(`diagram ${layout.className}`)
    .attrs({ 'aria-labelledby': labelledBy, role: 'img', viewBox: layout.viewBox })
    .children(
      ArrowHead(h, marker),
      ...layout.boxes.map(([x, y, width, height, kind]) =>
        h.rect.attrs({
          class: `d-${kind}`,
          height: String(height),
          rx: kind === 'group' ? '16' : '12',
          width: String(width),
          x: String(x),
          y: String(y),
        }),
      ),
      ...layout.arrows.map(([x1, y1, x2, y2]) =>
        h.line.attrs({
          class: 'd-line',
          'marker-end': `url(#${marker})`,
          x1: String(x1),
          x2: String(x2),
          y1: String(y1),
          y2: String(y2),
        }),
      ),
      ...layout.labels.map(([x, y, text, kind, anchor = 'middle']) =>
        h.svgText
          .attrs({ class: `d-${kind}`, 'text-anchor': anchor, x: String(x), y: String(y) })
          .children(text),
      ),
    );
};

/** The diagram of a request from the browser to the app in a worktree, with its caption. */
const Diagram = <Message>(h: Html.H<Message>) =>
  h.figure
    .class('diagram-figure')
    .children(
      Drawing(h, wide, 'diagram-caption'),
      Drawing(h, narrow, 'diagram-caption'),
      h.figcaption
        .class('sr-only')
        .attr('id', 'diagram-caption')
        .children(
          'A browser requests https://app.feat-x.dev.example.com. On the tunnel server, Caddy ends TLS with a certificate from your own root CA and asks the sign-in service whether the visitor is signed in. frps then routes the request by host name to the frpc that registered it. That frpc runs in the worktree on the dev machine, dialed out to the server, and passes the request to the app on 127.0.0.1:4123.',
        ),
    );

export { Diagram };
