import type { AppState } from '../protocol'
import { focusKey } from './dom'
import type { Store } from './store'
import type { Busy, LineView, SelectionInput, SetupMode, Tab } from './types'
import { getErrorCode, getErrorDetail, type ErrorCode } from './utils/errors'
import { getSafeUrl } from './utils/links'
import { isRepoName, isRepoPath } from './utils/repo-name'
import { getLineViewsAfter, getStateAfterAnswer, toggleId } from './utils/state'
import { getNameDraft, getPrimaryAction, getTickedIds, hasNewShortcuts } from './utils/view-model'

/** The most Orca allows. Checks reach GitHub, and an apply may install plugins. */
const REQUEST_OPTIONS = { timeoutMs: 120_000 } as const
const COPIED_MS = 2000

export const NAME_INPUT_KEY = 'name-input'
export const REPO_INPUT_KEY = 'repo-input'
export const SETTINGS_FILE_KEY = 'settings-file'

type RequestInput = { busy: Busy; send: () => Promise<AppState> }

export type Actions = ReturnType<typeof createActions>

export function createActions(store: Store) {
  /** Null when it worked. */
  async function request({ busy, send }: RequestInput): Promise<ErrorCode | null> {
    store.set({ busy, notice: null })
    try {
      const app = await send()
      store.set(getStateAfterAnswer({ state: store.get(), app }))
      return null
    } catch (error) {
      const code = getErrorCode(error)
      store.set({ busy: null, notice: { kind: 'error', code, detail: getErrorDetail(error) } })
      return code
    }
  }

  const check = () =>
    request({
      busy: { kind: 'check' },
      send: () => orca.plugin.request('sync.check', undefined, REQUEST_OPTIONS)
    })

  function showResult(): void {
    const { app } = store.get()
    if (app?.status !== 'ready') return
    if (app.changes.length > 0 || app.skips.length > 0) store.set({ tab: 'changes' })
  }

  async function apply(): Promise<void> {
    const { app, untickedItemIds } = store.get()
    if (app?.status !== 'ready') return
    const changeIds = getTickedIds({ changes: app.changes, untickedItemIds })
    const tickedIds = new Set(changeIds)
    const ticked = app.changes.filter((change) => tickedIds.has(change.id))
    const code = await request({
      busy: { kind: 'apply' },
      send: () => orca.plugin.request('sync.apply', { changeIds }, REQUEST_OPTIONS)
    })
    if (code === 'stale_check') {
      const recheckCode = await check()
      if (recheckCode === null) store.set({ notice: { kind: 'error', code } })
      return
    }
    const result = store.get().app
    if (code !== null || result?.status !== 'ready') return
    if (hasNewShortcuts({ applied: ticked, app: result })) store.set({ notice: { kind: 'newShortcuts' } })
    if (result.changes.length + result.skips.length === 0) store.set({ tab: 'overview' })
  }

  async function loadLines(id: string): Promise<void> {
    store.set({ lineViews: { ...store.get().lineViews, [id]: { status: 'loading' } } })
    let view: LineView
    try {
      const { views } = await orca.plugin.request('change.view', { id })
      view = { status: 'ready', views }
    } catch (error) {
      view = { status: 'error', code: getErrorCode(error) }
    }
    store.set({ lineViews: getLineViewsAfter({ state: store.get(), id, view }) })
  }

  function refuseName(key: string): void {
    store.set({ notice: { kind: 'error', code: 'invalid_name' } })
    focusKey(key)
  }

  return {
    check,

    async runPrimary(): Promise<void> {
      const { app, tab, untickedItemIds } = store.get()
      if (app?.status !== 'ready') return
      const action = getPrimaryAction({ app, tab, untickedItemIds })
      switch (action.kind) {
        case 'apply':
          return apply()
        case 'review':
          return showResult()
        case 'check':
          await check()
          return showResult()
        default: {
          const unhandled: never = action
          return unhandled
        }
      }
    },

    async create(): Promise<void> {
      const { app, nameDraft } = store.get()
      if (app?.status !== 'notConnected') return
      const name = getNameDraft({ app, nameDraft }).trim()
      if (!isRepoName(name)) return refuseName(NAME_INPUT_KEY)
      await request({
        busy: { kind: 'create' },
        send: () => orca.plugin.request('repo.create', { name }, REQUEST_OPTIONS)
      })
    },

    async connect(repo: string): Promise<void> {
      const path = repo.trim()
      if (!isRepoPath(path)) return refuseName(REPO_INPUT_KEY)
      await request({
        busy: { kind: 'connect' },
        send: () => orca.plugin.request('repo.connect', { repo: path }, REQUEST_OPTIONS)
      })
    },

    async disconnect(): Promise<void> {
      await request({
        busy: { kind: 'disconnect' },
        send: () => orca.plugin.request('repo.disconnect', undefined, REQUEST_OPTIONS)
      })
    },

    async select(selection: SelectionInput): Promise<void> {
      await request({
        busy: { kind: 'selection', selection },
        send: () => orca.plugin.request('selection.set', selection, REQUEST_OPTIONS)
      })
    },

    async setSettingsFile(isOn: boolean): Promise<void> {
      const code = await request({
        busy: { kind: 'settingsFile', isOn },
        send: () => orca.plugin.request('settingsFile.set', { isOn }, REQUEST_OPTIONS)
      })
      if (code === null) store.set({ openIds: [] })
    },

    async checkSettingsFile(): Promise<void> {
      await request({
        busy: { kind: 'settingsFileCheck' },
        send: () => orca.plugin.request('settingsFile.check', undefined, REQUEST_OPTIONS)
      })
    },

    loadLines,

    async toggleLines(id: string): Promise<void> {
      const openIds = toggleId({ ids: store.get().openIds, id: `lines:${id}` })
      store.set({ openIds })
      const status = store.get().lineViews[id]?.status
      const isKnown = status === 'ready' || status === 'loading'
      if (openIds.includes(`lines:${id}`) && !isKnown) await loadLines(id)
    },

    async reveal(id: string): Promise<void> {
      try {
        await orca.plugin.request('file.reveal', { id })
      } catch (error) {
        store.set({ notice: { kind: 'error', code: getErrorCode(error) } })
      }
    },

    async openUrl(url: string): Promise<void> {
      const safeUrl = getSafeUrl(url)
      if (!safeUrl) return
      try {
        const result = await orca.shell?.openExternal(safeUrl)
        if (result?.opened || result?.reason === 'cancelled') return
      } catch (error) {
        console.warn('Opening the page failed', error)
      }
      store.set({ notice: { kind: 'openByHand', url: safeUrl } })
    },

    /** Frames may not use navigator.clipboard, only the copy command inside a press. */
    copy(text: string): void {
      let isCopied = false
      const handleCopy = (event: ClipboardEvent) => {
        event.clipboardData?.setData('text/plain', text)
        event.preventDefault()
        isCopied = true
      }
      document.addEventListener('copy', handleCopy)
      document.execCommand('copy')
      document.removeEventListener('copy', handleCopy)
      store.set({ isCopied, notice: isCopied ? null : { kind: 'copyByHand' } })
      if (isCopied) setTimeout(() => store.set({ isCopied: false }), COPIED_MS)
    },

    showSettingsFile(): void {
      store.set({ tab: 'settings' })
      focusKey(SETTINGS_FILE_KEY)
    },

    showTab: (tab: Tab) => store.set({ tab }),
    showSetup: (setupMode: SetupMode) => store.set({ setupMode, notice: null }),
    toggleOpen: (id: string) => store.set({ openIds: toggleId({ ids: store.get().openIds, id }) }),
    toggleTick: (itemId: string) =>
      store.set({ untickedItemIds: toggleId({ ids: store.get().untickedItemIds, id: itemId }) }),
    // Kept without a notice change, so an error stays readable while it is being fixed.
    typeName: (nameDraft: string) => store.set({ nameDraft }),
    typeRepo: (repoDraft: string) => store.set({ repoDraft })
  }
}
