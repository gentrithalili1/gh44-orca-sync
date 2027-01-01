import type { AppState } from '../../protocol'
import type { LineView, PanelState } from '../types'

export const createPanelState = (): PanelState => ({
  app: null,
  busy: null,
  notice: null,
  tab: 'overview',
  openIds: [],
  untickedItemIds: [],
  lineViews: {},
  setupMode: 'auto',
  nameDraft: null,
  repoDraft: '',
  isCopied: false
})

export function getStateAfterAnswer({ state, app }: { state: PanelState; app: AppState }): PanelState {
  const isSameScreen = state.app?.status === app.status
  const kept = isSameScreen ? state : createPanelState()
  const changeIds = new Set(app.status === 'ready' ? app.changes.map((change) => change.id) : [])
  return {
    ...kept,
    app,
    busy: null,
    notice: null,
    untickedItemIds: app.status === 'notConnected' ? [] : state.untickedItemIds,
    lineViews: Object.fromEntries(Object.entries(kept.lineViews).filter(([id]) => changeIds.has(id)))
  }
}

export const toggleId = ({ ids, id }: { ids: string[]; id: string }): string[] =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]

type LineViewInput = { state: PanelState; id: string; view: LineView }

/** Drops an answer nobody waits for any more, because its change left the list. */
export const getLineViewsAfter = ({ state, id, view }: LineViewInput): PanelState['lineViews'] =>
  state.lineViews[id] ? { ...state.lineViews, [id]: view } : state.lineViews
