import type { AppState, ChangeView, PartId } from '../protocol'
import type { Actions } from './actions'
import type { ErrorCode } from './utils/errors'

export type Tab = 'overview' | 'changes' | 'settings'

/** `auto` shows the found repo when there is one, else the create form. */
export type SetupMode = 'auto' | 'create' | 'existing'

export type SelectionInput = { part: PartId; group?: string; isOn: boolean }

export type Busy =
  | { kind: 'check' | 'apply' | 'create' | 'connect' | 'disconnect' }
  | { kind: 'settingsFile'; isOn: boolean }
  | { kind: 'settingsFileCheck' }
  | { kind: 'selection'; selection: SelectionInput }

export type Notice =
  | { kind: 'error'; code: ErrorCode; detail?: string | null }
  | { kind: 'openByHand'; url: string }
  | { kind: 'copyByHand' }
  | { kind: 'newShortcuts' }

/** The lines of one change, asked for when it is opened. */
export type LineView =
  | { status: 'loading' }
  | { status: 'error'; code: ErrorCode }
  | { status: 'ready'; views: ChangeView[] }

export type ReadyState = Extract<AppState, { status: 'ready' }>

export type NotConnectedState = Extract<AppState, { status: 'notConnected' }>
export type SignedOutState = Extract<AppState, { status: 'signedOut' }>
export type StoppedState = Extract<AppState, { status: 'stopped' }>

export type PanelState = {
  /** Null until the first answer. */
  app: AppState | null
  busy: Busy | null
  notice: Notice | null
  tab: Tab
  /** Ids of everything unfolded: parts, to-dos, compared skips, inline questions. */
  openIds: string[]
  /** Kept as what is off, so a change found later starts ticked. Never cleaned up: an item can come back. */
  untickedItemIds: string[]
  /** By change id. */
  lineViews: Record<string, LineView>
  setupMode: SetupMode
  /** Null until typed in, so the suggested name shows. */
  nameDraft: string | null
  repoDraft: string
  isCopied: boolean
}

export type ViewContext = { state: PanelState; actions: Actions; locale: string; now: number }

/** `header` stays in view while `body` scrolls; notices show between them. */
export type ScreenView = { header: HTMLElement[]; body: HTMLElement[] }
