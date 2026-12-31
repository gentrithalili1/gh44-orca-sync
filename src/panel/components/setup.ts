import { NAME_INPUT_KEY, REPO_INPUT_KEY } from '../actions'
import { h } from '../dom'
import { getBusyLabel, messages } from '../messages'
import type { NotConnectedState, ScreenView, SetupMode, ViewContext } from '../types'
import { formatRelativeTime } from '../utils/format'
import { getNameDraft } from '../utils/view-model'
import { button, paragraph, truncated } from './elements'
import { title } from './header'

type SetupInput = { app: NotConnectedState; context: ViewContext }

type FieldInput = {
  key: string
  label: string
  value: string
  prefix?: string
  placeholder?: string
  context: ViewContext
  onInput: (value: string) => void
  onSubmit: () => void
}

function field(input: FieldInput): HTMLElement {
  const { state } = input.context
  const hasError = state.notice?.kind === 'error'
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.isComposing && state.busy === null) input.onSubmit()
  }
  return h({
    tag: 'label',
    className: 'field',
    children: [
      h({ tag: 'span', className: 'field-label', text: input.label }),
      h({
        tag: 'span',
        className: 'field-box',
        children: [
          input.prefix ? truncated({ text: input.prefix, className: 'prefix' }) : null,
          h({
            tag: 'input',
            key: input.key,
            value: input.value,
            isDisabled: state.busy !== null,
            attributes: {
              type: 'text',
              autocomplete: 'off',
              autocapitalize: 'off',
              spellcheck: 'false',
              placeholder: input.placeholder ?? null,
              'aria-invalid': hasError ? 'true' : null,
              'aria-describedby': hasError ? 'notice' : null
            },
            onInput: input.onInput,
            onKeyDown: handleKeyDown
          })
        ]
      })
    ]
  })
}

const intro = ({ heading, help }: { heading: string; help: HTMLElement }): HTMLElement =>
  h({ tag: 'div', className: 'intro', children: [title({ text: heading }), help] })

const form = (children: (HTMLElement | null)[]): HTMLElement => h({ tag: 'div', className: 'form', children })

function submitButton({
  text,
  context,
  onPress
}: {
  text: string
  context: ViewContext
  onPress: () => void
}) {
  const { busy } = context.state
  return button({
    key: 'primary',
    variant: 'primary',
    isWide: true,
    text: busy && busy.kind !== 'check' ? getBusyLabel(busy) : text,
    isDisabled: busy !== null,
    onPress
  })
}

type ModeLinkInput = {
  text: string
  mode: SetupMode
  focusKey: string
  context: ViewContext
}

const modeLink = ({ text, mode, focusKey, context }: ModeLinkInput): HTMLElement =>
  button({
    key: `mode:${mode}`,
    variant: 'link',
    text,
    isDisabled: context.state.busy !== null,
    returnFocusKey: focusKey,
    onPress: () => context.actions.showSetup(mode)
  })

const backLink = ({ app, context }: SetupInput): HTMLElement | null =>
  app.found === null
    ? null
    : modeLink({ text: messages.setup.back, mode: 'auto', focusKey: 'primary', context })

function foundScreen({
  found,
  context
}: {
  found: NonNullable<NotConnectedState['found']>
  context: ViewContext
}) {
  const { fullName, syncedAt } = found
  const { locale, now, actions } = context
  const synced =
    syncedAt === null ? '' : messages.setup.synced(formatRelativeTime({ at: syncedAt, now, locale }))
  const help = h({
    tag: 'p',
    className: 'one-line',
    children: [truncated({ text: fullName }), h({ tag: 'span', className: 'fixed', text: synced })]
  })
  return {
    header: [intro({ heading: messages.setup.foundTitle, help })],
    body: [
      form([
        submitButton({
          text: messages.setup.connect,
          context,
          onPress: () => void actions.connect(fullName)
        }),
        modeLink({
          text: messages.useAnotherRepo,
          mode: 'existing',
          focusKey: REPO_INPUT_KEY,
          context
        })
      ])
    ]
  }
}

function createScreen({ app, context }: SetupInput): ScreenView {
  const { state, actions } = context
  const handleSubmit = () => void actions.create()
  return {
    header: [intro({ heading: messages.setup.title, help: paragraph({ text: messages.setup.help }) })],
    body: [
      form([
        field({
          key: NAME_INPUT_KEY,
          label: messages.setup.name,
          prefix: `${app.login}/`,
          value: getNameDraft({ app, nameDraft: state.nameDraft }),
          context,
          onInput: actions.typeName,
          onSubmit: handleSubmit
        }),
        submitButton({ text: messages.setup.create, context, onPress: handleSubmit }),
        modeLink({
          text: messages.setup.useExisting,
          mode: 'existing',
          focusKey: REPO_INPUT_KEY,
          context
        }),
        backLink({ app, context })
      ])
    ]
  }
}

function existingScreen({ app, context }: SetupInput): ScreenView {
  const { state, actions } = context
  const handleSubmit = () => void actions.connect(state.repoDraft)
  return {
    header: [
      intro({
        heading: messages.setup.existingTitle,
        help: paragraph({ text: messages.setup.existingHelp })
      })
    ],
    body: [
      form([
        field({
          key: REPO_INPUT_KEY,
          label: messages.setup.path,
          placeholder: messages.setup.pathPlaceholder,
          value: state.repoDraft,
          context,
          onInput: actions.typeRepo,
          onSubmit: handleSubmit
        }),
        submitButton({ text: messages.setup.connect, context, onPress: handleSubmit }),
        modeLink({
          text: messages.setup.createNew,
          mode: 'create',
          focusKey: NAME_INPUT_KEY,
          context
        }),
        backLink({ app, context })
      ])
    ]
  }
}

export function setup({ app, context }: SetupInput): ScreenView {
  const { setupMode } = context.state
  switch (setupMode) {
    case 'existing':
      return existingScreen({ app, context })
    case 'create':
      return createScreen({ app, context })
    case 'auto':
      return app.found ? foundScreen({ found: app.found, context }) : createScreen({ app, context })
    default: {
      const unhandled: never = setupMode
      return unhandled
    }
  }
}
