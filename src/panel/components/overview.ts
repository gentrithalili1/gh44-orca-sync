import { PART_LABELS, type PartGroup, type PartId, type PartState, type Todo } from '../../protocol'
import { h } from '../dom'
import { icon, type IconName } from '../icons'
import { messages } from '../messages'
import type { ReadyState, ViewContext } from '../types'
import { formatCount } from '../utils/format'
import { getSafeUrl } from '../utils/links'
import { getAppliedParts, getPartCount, isUploadPaused } from '../utils/view-model'
import { button, paragraph, section, truncated } from './elements'

const PART_ICONS: Record<PartId, IconName> = {
  settings: 'sliders',
  shortcuts: 'keyboard',
  plugins: 'plug',
  bots: 'bot',
  skills: 'spark',
  memory: 'notes'
}

const TODO_ICONS: Record<Todo['kind'], IconName> = {
  approvePlugin: 'plug',
  reinstallPlugin: 'plug',
  createBot: 'bot',
  addPicture: 'image',
  signInTool: 'user'
}

type PartInput = { part: PartState; context: ViewContext }

function getCountText({ part, context }: PartInput): string {
  const count = getPartCount(part)
  const format = (value: number) => formatCount({ count: value, locale: context.locale })
  return count.kind === 'all' ? format(count.count) : `${format(count.on)} / ${format(count.total)}`
}

function partName({ part, context }: PartInput): HTMLElement {
  const name = PART_LABELS[part.id]
  if (part.groups.length === 0) return h({ tag: 'span', className: 'name', text: name })
  const openId = `part:${part.id}`
  const isOpen = context.state.openIds.includes(openId)
  return h({
    tag: 'button',
    key: `open:${openId}`,
    className: 'name disclosure',
    attributes: {
      'aria-expanded': String(isOpen),
      'aria-controls': isOpen ? `groups-${part.id}` : null
    },
    onPress: () => context.actions.toggleOpen(openId),
    children: [
      h({ tag: 'span', text: name }),
      icon({ name: 'chevron', size: 14 }),
      !isOpen && part.groups.some((group) => group.warning)
        ? icon({ name: 'warning', size: 14, className: 'warning', label: messages.overview.hasWarning })
        : null
    ]
  })
}

const pausedName = ({ part, context }: PartInput): HTMLElement =>
  h({
    tag: 'div',
    className: 'stack',
    children: [
      partName({ part, context }),
      h({
        tag: 'button',
        key: 'not-uploading',
        className: 'text-link',
        text: messages.overview.notUploading,
        onPress: () => context.actions.showSettingsFile()
      })
    ]
  })

const groupWarning = ({ id, text }: { id: string; text: string }): HTMLElement =>
  h({
    tag: 'div',
    className: 'group-warning',
    children: [
      icon({ name: 'warning', size: 14, className: 'warning' }),
      h({ tag: 'p', text, attributes: { id } })
    ]
  })

function groupRow({ part, group, context }: PartInput & { group: PartGroup }): HTMLElement {
  const { state, actions } = context
  const warningId = `warning-${part.id}-${group.id}`
  return h({
    tag: 'li',
    key: `group:${part.id}:${group.id}`,
    children: [
      h({
        tag: 'label',
        className: `row group${part.isOn && group.isOn ? '' : ' is-off'}`,
        children: [
          truncated({ text: group.label, className: 'name' }),
          group.note ? truncated({ text: group.note, className: 'detail' }) : null,
          h({
            tag: 'input',
            key: `group-check:${part.id}:${group.id}`,
            className: 'check',
            isChecked: group.isOn,
            isDisabled: state.busy !== null || !part.isOn,
            attributes: { type: 'checkbox', 'aria-describedby': group.warning ? warningId : null },
            onToggle: (isOn) => void actions.select({ part: part.id, group: group.id, isOn })
          })
        ]
      }),
      group.warning ? groupWarning({ id: warningId, text: group.warning }) : null
    ]
  })
}

function partItem({ part, context, isPaused }: PartInput & { isPaused: boolean }): HTMLElement {
  const { state, actions } = context
  const isOpen = part.groups.length > 0 && state.openIds.includes(`part:${part.id}`)
  return h({
    tag: 'li',
    key: `part:${part.id}`,
    children: [
      h({
        tag: 'div',
        className: `row${part.isOn ? '' : ' is-off'}`,
        children: [
          icon({ name: PART_ICONS[part.id] }),
          isPaused ? pausedName({ part, context }) : partName({ part, context }),
          part.id === 'memory' ? icon({ name: 'lock', size: 14, label: messages.overview.memoryLock }) : null,
          h({ tag: 'span', className: 'detail', text: getCountText({ part, context }) }),
          h({
            tag: 'input',
            key: `switch:${part.id}`,
            className: 'switch',
            isChecked: part.isOn,
            isDisabled: state.busy !== null,
            attributes: { type: 'checkbox', role: 'switch', 'aria-label': PART_LABELS[part.id] },
            onToggle: (isOn) => void actions.select({ part: part.id, isOn })
          })
        ]
      }),
      isOpen
        ? h({
            tag: 'ul',
            className: 'groups',
            attributes: { id: `groups-${part.id}`, 'aria-label': PART_LABELS[part.id] },
            children: part.groups.map((group) => groupRow({ part, group, context }))
          })
        : null
    ]
  })
}

function todoItem({ todo, context }: { todo: Todo; context: ViewContext }): HTMLElement {
  const { state, actions } = context
  const openId = `todo:${todo.id}`
  const url = getSafeUrl(todo.url)
  const hasDirectAction = url !== null || todo.hasFile === true
  const isOpen = hasDirectAction || state.openIds.includes(openId)
  const describe = (text: string) => ({ 'aria-label': `${text}: ${todo.label}` })
  return h({
    tag: 'li',
    key: openId,
    children: [
      h({
        tag: 'div',
        className: 'row',
        children: [
          icon({ name: TODO_ICONS[todo.kind] }),
          truncated({ text: todo.label, className: 'name' }),
          url === null
            ? null
            : button({
                key: `open-url:${todo.id}`,
                text: messages.overview.open,
                attributes: describe(messages.overview.open),
                onPress: () => void actions.openUrl(url)
              }),
          todo.hasFile
            ? button({
                key: `show-file:${todo.id}`,
                text: messages.showFile,
                attributes: describe(messages.showFile),
                isDisabled: state.busy !== null,
                onPress: () => void actions.reveal(todo.id)
              })
            : null,
          hasDirectAction
            ? null
            : button({
                key: `how:${todo.id}`,
                text: messages.overview.how,
                attributes: { ...describe(messages.overview.how), 'aria-expanded': String(isOpen) },
                onPress: () => actions.toggleOpen(openId)
              })
        ]
      }),
      isOpen ? paragraph({ text: todo.help, className: 'fold' }) : null
    ]
  })
}

export function overview({ app, context }: { app: ReadyState; context: ViewContext }): HTMLElement[] {
  const parts = getAppliedParts({ parts: app.parts, busy: context.state.busy })
  const format = (count: number) => formatCount({ count, locale: context.locale })
  const partsSection = section({
    key: 'parts',
    title: messages.overview.sync,
    count: `${format(parts.filter((part) => part.isOn).length)} / ${format(parts.length)}`,
    items: parts.map((part) =>
      partItem({ part, context, isPaused: isUploadPaused({ part, settingsFile: app.settingsFile }) })
    )
  })
  if (app.todos.length === 0) return [partsSection]
  return [
    partsSection,
    section({
      key: 'todos',
      title: messages.overview.leftForYou,
      count: format(app.todos.length),
      items: app.todos.map((todo) => todoItem({ todo, context }))
    })
  ]
}
