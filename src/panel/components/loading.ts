import { h } from '../dom'
import { getBusyLabel, messages } from '../messages'
import type { ScreenView, ViewContext } from '../types'
import { isRepoProblem } from '../utils/errors'
import { button, hidden } from './elements'
import { title } from './header'
import { checkButton } from './signed-out'

const ROW_WIDTHS = [62, 74, 52, 40, 70, 88]

const bone = (className: string): HTMLElement => h({ tag: 'span', className: `bone ${className}` })

const boneRow = (width: number): HTMLElement => {
  const name = bone('bone-name')
  name.style.width = `${width}px`
  return h({
    tag: 'div',
    className: 'row',
    children: [bone('bone-icon'), name, bone('bone-switch')]
  })
}

export const loading = (): ScreenView => ({
  header: [
    hidden(messages.loading),
    h({
      tag: 'div',
      className: 'header is-loading',
      attributes: { 'aria-hidden': 'true' },
      children: [bone('bone-title'), bone('bone-button'), bone('bone-repo')]
    }),
    h({
      tag: 'div',
      className: 'tabs is-loading',
      attributes: { 'aria-hidden': 'true' },
      children: [bone('bone-tab'), bone('bone-tab'), bone('bone-tab')]
    })
  ],
  body: [
    h({
      tag: 'div',
      className: 'bone-rows is-loading',
      attributes: { 'aria-hidden': 'true' },
      children: ROW_WIDTHS.map(boneRow)
    })
  ]
})

/** A repo that can't be used fails every check, so there is a way to leave it. */
const leaveRepoButton = ({ state, actions }: ViewContext): HTMLElement =>
  button({
    key: 'use-another',
    text: state.busy?.kind === 'disconnect' ? getBusyLabel(state.busy) : messages.useAnotherRepo,
    isDisabled: state.busy !== null,
    onPress: () => void actions.disconnect()
  })

export function failed(context: ViewContext): ScreenView {
  const { notice } = context.state
  const isStuck = notice?.kind === 'error' && isRepoProblem(notice.code)
  return {
    header: [h({ tag: 'div', className: 'intro', children: [title({ text: messages.failed.title })] })],
    body: [
      h({
        tag: 'div',
        className: 'form',
        children: [checkButton({ context, isPrimary: true }), isStuck ? leaveRepoButton(context) : null]
      })
    ]
  }
}
