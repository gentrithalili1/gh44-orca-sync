import type { Skip } from '../../protocol'
import { h } from '../dom'
import { messages } from '../messages'
import type { ReadyState, ViewContext } from '../types'
import { formatCount } from '../utils/format'
import { getChangeGroups } from '../utils/view-model'
import { changeItem } from './change-item'
import { button, paragraph, section, stack, statusIcon, truncated } from './elements'

const comparedValue = ({ label, value }: { label: string; value: string }): HTMLElement[] => [
  h({ tag: 'dt', text: label }),
  h({
    tag: 'dd',
    className: value === '' ? 'is-empty' : 'code',
    text: value === '' ? messages.changes.emptyValue : value
  })
]

const comparison = (skip: Extract<Skip, { reason: 'conflict' }>): HTMLElement =>
  h({
    tag: 'div',
    className: 'fold',
    children: [
      h({
        tag: 'dl',
        children: [
          ...comparedValue({ label: messages.changes.here, value: skip.here }),
          ...comparedValue({ label: messages.changes.repo, value: skip.repo })
        ]
      }),
      paragraph({ text: messages.changes.solve })
    ]
  })

type SkipParts = { row: (Element | null)[]; fold?: HTMLElement }

function getSkipParts({ skip, context }: { skip: Skip; context: ViewContext }): SkipParts {
  const { state, actions, locale } = context
  const describe = (text: string) => ({ 'aria-label': `${text}: ${skip.label}` })
  switch (skip.reason) {
    case 'conflict': {
      const openId = `skip:${skip.id}`
      const isOpen = state.openIds.includes(openId)
      return {
        row: [
          statusIcon({ name: 'warning', tone: 'warning' }),
          stack({ title: skip.label, lines: [paragraph({ text: messages.changes.conflict })] }),
          button({
            key: `compare:${skip.id}`,
            text: messages.changes.compare,
            attributes: { ...describe(messages.changes.compare), 'aria-expanded': String(isOpen) },
            onPress: () => actions.toggleOpen(openId)
          })
        ],
        ...(isOpen ? { fold: comparison(skip) } : {})
      }
    }
    case 'secret': {
      const line = formatCount({ count: skip.line, locale })
      return {
        row: [
          statusIcon({ name: 'warning', tone: 'error' }),
          stack({
            title: skip.label,
            lines: [
              paragraph({ text: messages.changes.secret(line) }),
              truncated({ text: skip.file, className: 'code' })
            ]
          }),
          button({
            key: `show-file:${skip.id}`,
            text: messages.showFile,
            attributes: describe(messages.showFile),
            isDisabled: state.busy !== null,
            onPress: () => void actions.reveal(skip.id)
          })
        ]
      }
    }
    case 'failed':
      return {
        row: [
          statusIcon({ name: 'warning', tone: 'error' }),
          stack({ title: skip.label, lines: [paragraph({ text: skip.message })] })
        ]
      }
    default: {
      const unhandled: never = skip
      return unhandled
    }
  }
}

function skipItem({ skip, context }: { skip: Skip; context: ViewContext }): HTMLElement {
  const { row, fold } = getSkipParts({ skip, context })
  return h({
    tag: 'li',
    key: `skip:${skip.id}`,
    children: [h({ tag: 'div', className: 'row', children: row }), fold ?? null]
  })
}

function getEmptyText(app: ReadyState): string {
  if (app.parts.every((part) => !part.isOn)) return messages.changes.allOff
  return app.skips.length > 0 ? messages.changes.restMatches : messages.changes.allMatch
}

export function changes({ app, context }: { app: ReadyState; context: ViewContext }): HTMLElement[] {
  const format = (count: number) => formatCount({ count, locale: context.locale })

  const groups = getChangeGroups(app.changes).map((group) =>
    section({
      key: group.direction,
      title: messages.changes[group.direction],
      count: format(group.changes.length),
      items: group.changes.map((change) => changeItem({ change, context }))
    })
  )

  const skipped =
    app.skips.length === 0
      ? []
      : [
          section({
            key: 'skipped',
            title: messages.changes.skipped,
            count: format(app.skips.length),
            items: app.skips.map((skip) => skipItem({ skip, context }))
          })
        ]
  const empty = app.changes.length === 0 ? [paragraph({ text: getEmptyText(app), className: 'empty' })] : []
  return [...empty, ...groups, ...skipped]
}
