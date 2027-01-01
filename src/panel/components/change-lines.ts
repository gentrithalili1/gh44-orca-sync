import type { Change, ChangeView } from '../../protocol'
import { h } from '../dom'
import { messages } from '../messages'
import type { LineView, ViewContext } from '../types'
import { formatCount } from '../utils/format'
import { button, hidden, paragraph } from './elements'

type Line = ChangeView['lines'][number]

const lineItem = ({ kind, text }: Line): HTMLElement =>
  h({
    tag: 'li',
    className: `line ${kind}`,
    children: [
      h({
        tag: 'span',
        className: 'line-mark',
        text: messages.lines.marks[kind],
        attributes: { 'aria-hidden': 'true' }
      }),
      hidden(messages.lines[kind]),
      h({ tag: 'span', className: 'line-text', text })
    ]
  })

type SideInput = { view: ChangeView; hasHeading: boolean; label: string; locale: string }

function side({ view, hasHeading, label, locale }: SideInput): HTMLElement[] {
  const name = messages.changes[view.target]
  const heading = hasHeading ? [h({ tag: 'h3', text: name })] : []
  if (view.note !== undefined) return [...heading, paragraph({ text: view.note })]
  if (view.lines.length + view.hiddenCount === 0)
    return [...heading, paragraph({ text: messages.lines.none })]
  const lines = h({
    tag: 'div',
    className: 'lines code',
    // Focusable, so the keyboard can scroll it.
    attributes: { role: 'region', tabindex: '0', 'aria-label': `${label}, ${name}` },
    children: [h({ tag: 'ul', children: view.lines.map(lineItem) })]
  })
  if (view.hiddenCount === 0) return [...heading, lines]
  const hiddenText = messages.lines.hidden({
    count: view.hiddenCount,
    text: formatCount({ count: view.hiddenCount, locale })
  })
  return [...heading, lines, paragraph({ text: hiddenText })]
}

type ChangeLinesInput = { change: Change; view: LineView; context: ViewContext }

function getContent({ change, view, context }: ChangeLinesInput): HTMLElement[] {
  const { state, actions, locale } = context
  switch (view.status) {
    case 'loading':
      return [h({ tag: 'p', text: messages.lines.loading, attributes: { role: 'status' } })]
    case 'error': {
      const isStale = view.code === 'stale_check'
      return [
        h({
          tag: 'p',
          text: isStale ? messages.lines.stale : messages.lines.failed,
          attributes: { role: 'alert' }
        }),
        h({
          tag: 'div',
          className: 'buttons',
          children: [
            button({
              key: `retry:${change.id}`,
              text: isStale ? messages.checkAgain : messages.lines.retry,
              isDisabled: state.busy !== null,
              returnFocusKey: `lines:${change.id}`,
              onPress: () => void (isStale ? actions.check() : actions.loadLines(change.id))
            })
          ]
        })
      ]
    }
    case 'ready':
      return view.views.flatMap((oneSide) =>
        side({ view: oneSide, hasHeading: view.views.length > 1, label: change.label, locale })
      )
    default: {
      const unhandled: never = view
      return unhandled
    }
  }
}

export const changeLines = (input: ChangeLinesInput): HTMLElement =>
  h({
    tag: 'div',
    className: 'fold',
    attributes: { id: `lines-${input.change.id}`, 'aria-busy': String(input.view.status === 'loading') },
    children: getContent(input)
  })
