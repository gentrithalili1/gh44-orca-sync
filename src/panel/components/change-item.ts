import type { Change } from '../../protocol'
import { h } from '../dom'
import { icon } from '../icons'
import type { ViewContext } from '../types'
import { changeLines } from './change-lines'
import { truncated } from './elements'

export function changeItem({ change, context }: { change: Change; context: ViewContext }): HTMLElement {
  const { state, actions } = context
  const isTicked = !state.untickedItemIds.includes(change.itemId)
  const openId = `lines:${change.id}`
  const isOpen = state.openIds.includes(openId)
  const view = state.lineViews[change.id]
  // Opening asks the worker, which is taken while something else runs.
  const isWaiting = state.busy !== null && !isOpen && view?.status !== 'ready'
  return h({
    tag: 'li',
    key: `change:${change.itemId}`,
    children: [
      h({
        tag: 'div',
        className: `row change${isTicked ? '' : ' is-off'}`,
        children: [
          h({
            tag: 'label',
            className: 'check-area',
            children: [
              h({
                tag: 'input',
                key: `tick:${change.itemId}`,
                className: 'check',
                isChecked: isTicked,
                isDisabled: state.busy !== null,
                attributes: { type: 'checkbox', 'aria-label': change.label },
                onToggle: () => actions.toggleTick(change.itemId)
              })
            ]
          }),
          h({
            tag: 'button',
            key: openId,
            className: 'name disclosure',
            isDisabled: isWaiting,
            attributes: {
              'aria-expanded': String(isOpen),
              'aria-controls': isOpen ? `lines-${change.id}` : null
            },
            onPress: () => void actions.toggleLines(change.id),
            children: [
              truncated({ text: change.label }),
              icon({ name: 'chevron', size: 14 }),
              truncated({ text: change.detail, className: 'detail' })
            ]
          })
        ]
      }),
      isOpen && view ? changeLines({ change, view, context }) : null
    ]
  })
}
