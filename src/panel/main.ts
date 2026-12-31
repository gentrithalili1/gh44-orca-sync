import { createActions } from './actions'
import { TITLE_KEY } from './components/header'
import { notice } from './components/notice'
import { screen } from './components/screen'
import { keepFocus, listen, patchChildren } from './dom'
import { getBusyLabel } from './messages'
import { createStore } from './store'
import type { ViewContext } from './types'

const CLOCK_MS = 60_000

function getSlot(id: string): HTMLElement {
  const slot = document.getElementById(id)
  if (!slot) throw new Error(`The panel page has no #${id}`)
  return slot
}

const slots = {
  header: getSlot('header'),
  notice: getSlot('notice'),
  body: getSlot('body'),
  announcer: getSlot('announcer')
}

const store = createStore({ onChange: () => render() })
const actions = createActions(store)

function render(): void {
  const state = store.get()
  const context: ViewContext = { state, actions, locale: orca.locale, now: Date.now() }
  const view = screen(context)
  keepFocus({
    fallbackKey: TITLE_KEY,
    render: () => {
      patchChildren({ parent: slots.header, next: view.header })
      patchChildren({ parent: slots.notice, next: notice(context) })
      patchChildren({ parent: slots.body, next: view.body })
    }
  })
  // The title says how it ended: "Up to date", "6 changes", "Sync stopped".
  const announcement = state.busy ? getBusyLabel(state.busy) : slots.header.querySelector('h1')?.textContent
  if (slots.announcer.textContent !== announcement) slots.announcer.textContent = announcement ?? ''
}

listen()
void actions.check()
setInterval(render, CLOCK_MS)
