import { h } from '../dom'
import { errorMessages, messages } from '../messages'
import type { Notice, ViewContext } from '../types'
import { button, paragraph, statusIcon } from './elements'

function getNoticeText(notice: Notice): string {
  switch (notice.kind) {
    case 'error':
      return notice.detail ?? errorMessages[notice.code].text
    case 'openByHand':
      return messages.openByHand(notice.url)
    case 'newShortcuts':
      return messages.newShortcuts
    case 'copyByHand':
      return messages.copyByHand
    default: {
      const unhandled: never = notice
      return unhandled
    }
  }
}

export function notice({ state, actions }: ViewContext): HTMLElement[] {
  if (!state.notice) return []
  // Without an answer yet, the screen itself has the button.
  const canCheck =
    state.notice.kind === 'error' && errorMessages[state.notice.code].canCheck && state.app !== null
  return [
    h({
      tag: 'div',
      className: 'notice',
      children: [
        state.notice.kind === 'newShortcuts'
          ? statusIcon({ name: 'keyboard', tone: 'quiet' })
          : statusIcon({ name: 'warning', tone: 'warning' }),
        paragraph({ text: getNoticeText(state.notice) }),
        canCheck
          ? button({
              key: 'notice-check',
              text: messages.checkAgain,
              returnFocusKey: 'primary',
              isDisabled: state.busy !== null,
              onPress: () => void actions.check()
            })
          : null
      ]
    })
  ]
}
