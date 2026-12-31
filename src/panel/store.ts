import type { PanelState } from './types'
import { createPanelState } from './utils/state'

export type Store = {
  get: () => PanelState
  set: (changes: Partial<PanelState>) => void
}

export function createStore({ onChange }: { onChange: () => void }): Store {
  let state = createPanelState()
  return {
    get: () => state,
    set: (changes) => {
      state = { ...state, ...changes }
      onChange()
    }
  }
}
