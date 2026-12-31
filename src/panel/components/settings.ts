import type { SettingsFileState } from '../../protocol'
import { SETTINGS_FILE_KEY } from '../actions'
import { h } from '../dom'
import { icon } from '../icons'
import { getBusyLabel, messages } from '../messages'
import type { ReadyState, ViewContext } from '../types'
import { getSettingsFileView } from '../utils/view-model'
import { button, paragraph, section, stack, statusIcon } from './elements'

type ReadyInput = { app: ReadyState; context: ViewContext }

type QuestionInput = {
  id: string
  text: string
  confirmText: string
  isBusy: boolean
  context: ViewContext
  onConfirm: () => void
}

function question({ id, text, confirmText, isBusy, context, onConfirm }: QuestionInput): HTMLElement {
  const { state, actions } = context
  const returnFocusKey = `ask:${id}`
  return h({
    tag: 'div',
    className: 'fold',
    children: [
      paragraph({ text }),
      h({
        tag: 'div',
        className: 'buttons',
        children: [
          button({
            key: `confirm:${id}`,
            variant: 'primary',
            text: isBusy && state.busy ? getBusyLabel(state.busy) : confirmText,
            isDisabled: state.busy !== null,
            returnFocusKey,
            onPress: onConfirm
          }),
          button({
            key: `cancel:${id}`,
            text: messages.cancel,
            isDisabled: state.busy !== null,
            returnFocusKey,
            onPress: () => actions.toggleOpen(id)
          })
        ]
      })
    ]
  })
}

function getFileText({ status, shouldRestart }: SettingsFileState): string {
  if (shouldRestart) return messages.settings.restart
  switch (status) {
    case 'on':
      return messages.settings.on
    case 'off':
      return messages.settings.off
    case 'unknown':
      return messages.settings.unknown
    default: {
      const unhandled: never = status
      return unhandled
    }
  }
}

function settingsFileItem({ app, context }: ReadyInput): HTMLElement {
  const { state, actions } = context
  const view = getSettingsFileView(app.settingsFile)
  const id = SETTINGS_FILE_KEY
  const isAsking = view.action === 'turnOn' && state.openIds.includes(id)
  const isBusy = state.busy?.kind === 'settingsFile'
  // Both share a key, so focus stays on the button when it flips.
  const key = `ask:${id}`

  const getAction = (): HTMLElement | null => {
    switch (view.action) {
      case 'turnOn':
        return button({
          key,
          text: messages.settings.turnOn,
          isDisabled: state.busy !== null,
          attributes: { 'aria-expanded': String(isAsking) },
          onPress: () => actions.toggleOpen(id)
        })
      case 'turnOff':
        return button({
          key,
          text: isBusy && state.busy ? getBusyLabel(state.busy) : messages.settings.turnOff,
          isDisabled: state.busy !== null,
          onPress: () => void actions.setSettingsFile(false)
        })
      case null:
        return null
      default: {
        const unhandled: never = view.action
        return unhandled
      }
    }
  }

  const steps =
    view.steps.length === 0
      ? null
      : h({
          tag: 'ol',
          className: 'fold steps',
          children: view.steps.map((text) => h({ tag: 'li', text }))
        })

  const check = h({
    tag: 'div',
    className: 'fold',
    children: [
      paragraph({ text: messages.settings.checkHelp }),
      h({
        tag: 'div',
        className: 'buttons',
        children: [
          button({
            key: 'check-settings-file',
            text:
              state.busy?.kind === 'settingsFileCheck' ? getBusyLabel(state.busy) : messages.settings.check,
            isDisabled: state.busy !== null,
            returnFocusKey: id,
            onPress: () => void actions.checkSettingsFile()
          })
        ]
      })
    ]
  })

  return h({
    tag: 'li',
    key: id,
    attributes: { tabindex: '-1' },
    children: [
      h({
        tag: 'div',
        className: 'row',
        children: [
          statusIcon({ name: 'file', tone: view.hasDot ? 'warning' : 'quiet' }),
          stack({
            title: messages.settings.file,
            lines: [paragraph({ text: getFileText(app.settingsFile) })]
          }),
          getAction()
        ]
      }),
      isAsking
        ? question({
            id,
            text: messages.settings.askTurnOn,
            confirmText: messages.settings.confirmTurnOn,
            isBusy,
            context,
            onConfirm: () => void actions.setSettingsFile(true)
          })
        : steps,
      view.canCheck && !isAsking ? check : null
    ]
  })
}

function repoItem({ app, context }: ReadyInput): HTMLElement {
  const { state, actions } = context
  const id = 'repo'
  const isAsking = state.openIds.includes(id)
  return h({
    tag: 'li',
    key: id,
    children: [
      h({
        tag: 'div',
        className: 'row',
        children: [
          icon({ name: 'branch' }),
          stack({ title: app.repo, lines: [paragraph({ text: messages.settings.isPrivate })] }),
          button({
            key: `ask:${id}`,
            text: messages.settings.change,
            isDisabled: state.busy !== null,
            attributes: { 'aria-expanded': String(isAsking) },
            onPress: () => actions.toggleOpen(id)
          })
        ]
      }),
      isAsking
        ? question({
            id,
            text: messages.settings.askChange,
            confirmText: messages.settings.confirmChange,
            isBusy: state.busy?.kind === 'disconnect',
            context,
            onConfirm: () => void actions.disconnect()
          })
        : null
    ]
  })
}

const gitHubItem = (login: string): HTMLElement =>
  h({
    tag: 'li',
    key: 'github',
    children: [
      h({
        tag: 'div',
        className: 'row',
        children: [
          icon({ name: 'user' }),
          stack({
            title: messages.settings.gitHub,
            lines: [paragraph({ text: messages.settings.signedInAs(login) })]
          })
        ]
      })
    ]
  })

export const settings = ({ app, context }: ReadyInput): HTMLElement[] => [
  section({
    key: 'computer',
    title: messages.settings.thisComputer,
    items: [settingsFileItem({ app, context }), repoItem({ app, context }), gitHubItem(app.login)]
  })
]
