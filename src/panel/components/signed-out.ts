import { h } from '../dom'
import { messages } from '../messages'
import type { ScreenView, SignedOutState, ViewContext } from '../types'
import { button, paragraph } from './elements'
import { title } from './header'

const GITHUB_CLI_URL = 'https://cli.github.com'

export function checkButton({
  context,
  isPrimary
}: {
  context: ViewContext
  isPrimary: boolean
}): HTMLElement {
  const { state, actions } = context
  return button({
    key: 'check',
    variant: isPrimary ? 'primary' : 'link',
    isWide: true,
    text: state.busy ? messages.checking : messages.checkAgain,
    isDisabled: state.busy !== null,
    onPress: () => void actions.check()
  })
}

export function signedOut({ app, context }: { app: SignedOutState; context: ViewContext }): ScreenView {
  const { state, actions } = context
  const copy = messages.signedOut
  const isMissing = app.reason === 'ghMissing'
  const heading = isMissing ? copy.missingTitle : copy.title
  const help = isMissing ? copy.missingHelp : copy.help
  return {
    header: [
      h({
        tag: 'div',
        className: 'intro',
        children: [title({ text: heading }), paragraph({ text: help })]
      })
    ],
    body: [
      h({
        tag: 'div',
        className: 'form',
        children: [
          isMissing
            ? button({
                key: 'get-cli',
                variant: 'primary',
                isWide: true,
                text: copy.getCli,
                onPress: () => void actions.openUrl(GITHUB_CLI_URL)
              })
            : null,
          h({
            tag: 'div',
            className: 'command',
            children: [
              h({ tag: 'code', text: app.command }),
              button({
                key: 'copy',
                text: state.isCopied ? copy.copied : copy.copy,
                attributes: { 'aria-label': state.isCopied ? copy.copied : copy.copyLabel },
                onPress: () => actions.copy(app.command)
              })
            ]
          }),
          checkButton({ context, isPrimary: !isMissing })
        ]
      })
    ]
  }
}
