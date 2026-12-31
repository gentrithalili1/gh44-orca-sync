import { h } from '../dom'
import { getBusyLabel, messages, stopMessages } from '../messages'
import type { ScreenView, StoppedState, ViewContext } from '../types'
import { getSafeUrl } from '../utils/links'
import { button, paragraph, statusIcon } from './elements'
import { header, refreshButton, title } from './header'

export function stopped({ app, context }: { app: StoppedState; context: ViewContext }): ScreenView {
  const { state, actions } = context
  const reason = stopMessages[app.reason]
  const url = getSafeUrl(app.url)
  return {
    header: [
      header({
        status: title({ text: messages.stopped.title, tone: 'error' }),
        repo: app.repo,
        detail: messages.stopped.details[app.reason],
        actions: [refreshButton(context)]
      })
    ],
    body: [
      h({
        tag: 'div',
        className: 'row is-top has-line',
        children: [
          statusIcon({ name: 'warning', tone: 'error' }),
          h({
            tag: 'div',
            className: 'stack',
            children: [
              h({ tag: 'h2', className: 'stack-title', text: reason.title }),
              paragraph({ text: reason.help }),
              h({
                tag: 'div',
                className: 'buttons',
                children: [
                  url === null
                    ? null
                    : button({
                        key: 'open-github',
                        text: messages.openGitHub,
                        onPress: () => void actions.openUrl(url)
                      }),
                  button({
                    key: 'use-another',
                    text:
                      state.busy?.kind === 'disconnect' ? getBusyLabel(state.busy) : messages.useAnotherRepo,
                    isDisabled: state.busy !== null,
                    onPress: () => void actions.disconnect()
                  })
                ]
              })
            ]
          })
        ]
      })
    ]
  }
}
