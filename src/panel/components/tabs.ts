import { focusKey, h } from '../dom'
import { messages } from '../messages'
import type { ReadyState, Tab, ViewContext } from '../types'
import { formatCount } from '../utils/format'
import { getSettingsFileView } from '../utils/view-model'
import { hidden } from './elements'

const TABS = ['overview', 'changes', 'settings'] as const satisfies readonly Tab[]

export const PANEL_ID = 'tab-panel'
export const getTabId = (tab: Tab): string => `tab-${tab}`

function getNextTab({ tab, key }: { tab: Tab; key: string }): Tab | undefined {
  const index = TABS.indexOf(tab)
  switch (key) {
    case 'ArrowRight':
      return TABS[(index + 1) % TABS.length]
    case 'ArrowLeft':
      return TABS.at(index - 1)
    case 'Home':
      return TABS[0]
    case 'End':
      return TABS.at(-1)
    default:
      return undefined
  }
}

function getBadge({ tab, app, locale }: { tab: Tab; app: ReadyState; locale: string }): HTMLElement[] {
  if (tab === 'changes' && app.changes.length > 0) {
    return [
      h({
        tag: 'span',
        className: 'pill',
        text: formatCount({ count: app.changes.length, locale })
      })
    ]
  }
  if (tab === 'settings' && getSettingsFileView(app.settingsFile).hasDot) {
    return [h({ tag: 'i', className: 'dot small warning' }), hidden(messages.tabs.needsYou)]
  }
  return []
}

export function tabs({ app, context }: { app: ReadyState; context: ViewContext }): HTMLElement {
  const { state, actions, locale } = context

  const handleKeyDown = (event: KeyboardEvent) => {
    const next = getNextTab({ tab: state.tab, key: event.key })
    if (!next) return
    event.preventDefault()
    actions.showTab(next)
    focusKey(getTabId(next))
  }

  return h({
    tag: 'div',
    className: 'tabs',
    attributes: { role: 'tablist', 'aria-label': messages.tabs.label },
    onKeyDown: handleKeyDown,
    children: TABS.map((tab) => {
      const isSelected = tab === state.tab
      return h({
        tag: 'button',
        key: getTabId(tab),
        attributes: {
          id: getTabId(tab),
          role: 'tab',
          'aria-selected': String(isSelected),
          'aria-controls': PANEL_ID,
          tabindex: isSelected ? '0' : '-1'
        },
        onPress: () => actions.showTab(tab),
        children: [h({ tag: 'span', text: messages.tabs[tab] }), ...getBadge({ tab, app, locale })]
      })
    })
  })
}
