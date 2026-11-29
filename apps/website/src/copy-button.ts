import { Command, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Effect, Schema } from 'effect';

const CopyButtonMessage = UiSchema.TaggedEnum({
  Cleared: {},
  ClickedCopy: {},
  FinishedCopy: { copied: Schema.Boolean },
});

const CopyText = Command.make('CopyText', { args: { text: Schema.String } }, ({ text }) =>
  Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
    Effect.as(CopyButtonMessage.FinishedCopy({ copied: true })),
    Effect.orElseSucceed(() => CopyButtonMessage.FinishedCopy({ copied: false })),
  ),
);

const WaitBeforeClearing = Command.make('WaitBeforeClearing', {}, () =>
  Effect.sleep('2 seconds').pipe(Effect.as(CopyButtonMessage.Cleared())),
);

const feedback = { Copied: 'Copied', Failed: 'Copy failed', Idle: '' } as const;

/**
 * A button that copies `text` to the clipboard and says whether it worked: on the button for
 * sighted readers, and through a status region for screen readers.
 */
const CopyButton = Html.component({
  message: CopyButtonMessage,
  model: Schema.Literals(['Idle', 'Copied', 'Failed']),
  name: 'CopyButton',
  props: Schema.Struct({ label: Schema.String, text: Schema.String }),
}).make({
  init: () => 'Idle' as const,
  update: {
    Cleared: () => 'Idle' as const,
    ClickedCopy: ($) => $.run(CopyText.make({ text: $.props.text })),
    FinishedCopy: ($, { copied }) =>
      $.set(copied ? 'Copied' : 'Failed').run(WaitBeforeClearing.make()),
  },
  view: (h, status) =>
    h.span.class('copy').children(
      h.button
        .class('copy-button')
        .attrs({ 'aria-label': h.props.label, 'data-status': status, type: 'button' })
        .on('click', CopyButtonMessage.ClickedCopy())
        .children(status === 'Idle' ? 'Copy' : feedback[status]),
      h.span.class('sr-only').attr('role', 'status').children(feedback[status]),
    ),
});

export { CopyButton };
