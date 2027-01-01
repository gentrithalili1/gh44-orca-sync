import { h } from '../dom'
import { icon } from '../icons'
import { getBusyLabel, messages } from '../messages'
import type { Busy, ReadyState, ViewContext } from '../types'
import { formatCount, formatRelativeTime } from '../utils/format'
import { getHeaderStatus, getPrimaryAction, type HeaderStatus } from '../utils/view-model'
import { button, truncated } from './elements'

export const TITLE_KEY = 'title'

export type Tone = 'ok' | 'warning' | 'error'

/** The heading of every screen; focus lands here when the focused control is gone. */
export const title = ({ text, tone }: { text: string; tone?: Tone }): HTMLElement =>
  h({
    tag: 'h1',
    key: TITLE_KEY,
    className: tone ? 'status' : '',
    attributes: { tabindex: '-1' },
    children: [
      tone ? h({ tag: 'i', className: `dot ${tone}`, attributes: { 'aria-hidden': 'true' } }) : null,
      h({ tag: 'span', text })
    ]
  })

export function getStatusText({ status, locale }: { status: HeaderStatus; locale: string }): string {
  if (status.kind === 'upToDate') return messages.header.upToDate
  const text = formatCount({ count: status.count, locale })
  return status.kind === 'changes'
    ? messages.header.changes({ count: status.count, text })
    : messages.header.skipped(text)
}

type HeaderInput = { status: HTMLElement; repo: string; detail: string; actions: HTMLElement[] }

export const header = ({ status, repo, detail, actions }: HeaderInput): HTMLElement =>
  h({
    tag: 'div',
    className: 'header',
    children: [
      status,
      h({ tag: 'div', className: 'header-actions', children: actions }),
      h({
        tag: 'div',
        className: 'header-repo',
        children: [truncated({ text: repo }), h({ tag: 'span', className: 'fixed', text: `· ${detail}` })]
      })
    ]
  })

export function refreshButton({ state, actions }: ViewContext): HTMLElement {
  const isChecking = state.busy?.kind === 'check'
  return h({
    tag: 'button',
    key: 'refresh',
    className: `icon-button${isChecking ? ' is-spinning' : ''}`,
    title: messages.checkAgain,
    isDisabled: state.busy !== null,
    attributes: { 'aria-label': messages.checkAgain },
    onPress: () => void actions.check(),
    children: [icon({ name: 'refresh' })]
  })
}

function getPrimaryLabel({ app, context }: { app: ReadyState; context: ViewContext }): string {
  const { state, locale } = context
  if (isPrimaryBusy(state.busy)) return getBusyLabel(state.busy)
  const action = getPrimaryAction({ app, tab: state.tab, untickedItemIds: state.untickedItemIds })
  if (action.kind !== 'apply') return messages.header.sync
  return messages.header.apply(formatCount({ count: action.count, locale }))
}

const isPrimaryBusy = (busy: Busy | null): busy is Busy => busy?.kind === 'check' || busy?.kind === 'apply'

export function readyHeader({ app, context }: { app: ReadyState; context: ViewContext }): HTMLElement {
  const { state, actions, locale, now } = context
  const status = getHeaderStatus(app)
  const action = getPrimaryAction({ app, tab: state.tab, untickedItemIds: state.untickedItemIds })
  const hasNothingTicked = action.kind === 'apply' && action.count === 0
  return header({
    status: title({
      text: getStatusText({ status, locale }),
      tone: status.kind === 'upToDate' ? 'ok' : 'warning'
    }),
    repo: app.repo,
    detail:
      app.syncedAt === null
        ? messages.header.neverSynced
        : formatRelativeTime({ at: app.syncedAt, now, locale }),
    actions: [
      button({
        key: 'primary',
        variant: 'primary',
        text: getPrimaryLabel({ app, context }),
        isDisabled: state.busy !== null || hasNothingTicked,
        onPress: () => void actions.runPrimary()
      }),
      refreshButton(context)
    ]
  })
}
