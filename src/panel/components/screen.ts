import { h } from '../dom'
import type { ReadyState, ScreenView, ViewContext } from '../types'
import { changes } from './changes'
import { readyHeader } from './header'
import { failed, loading } from './loading'
import { overview } from './overview'
import { settings } from './settings'
import { setup } from './setup'
import { signedOut } from './signed-out'
import { stopped } from './stopped'
import { getTabId, PANEL_ID, tabs } from './tabs'

const TAB_VIEWS = { overview, changes, settings } as const

function ready({ app, context }: { app: ReadyState; context: ViewContext }): ScreenView {
  const { tab } = context.state
  return {
    header: [readyHeader({ app, context }), tabs({ app, context })],
    body: [
      h({
        tag: 'div',
        key: `panel:${tab}`,
        attributes: { id: PANEL_ID, role: 'tabpanel', 'aria-labelledby': getTabId(tab) },
        children: TAB_VIEWS[tab]({ app, context })
      })
    ]
  }
}

export function screen(context: ViewContext): ScreenView {
  const { app, busy } = context.state
  if (app === null) return busy ? loading() : failed(context)
  switch (app.status) {
    case 'signedOut':
      return signedOut({ app, context })
    case 'notConnected':
      return setup({ app, context })
    case 'stopped':
      return stopped({ app, context })
    case 'ready':
      return ready({ app, context })
    default: {
      const unhandled: never = app
      return unhandled
    }
  }
}
