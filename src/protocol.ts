// The panel <-> worker contract. Both sides include this file; keep it free of runtime dependencies.

export const PART_IDS = ['settings', 'shortcuts', 'plugins', 'bots', 'skills', 'memory'] as const
export type PartId = (typeof PART_IDS)[number]
export const PART_LABELS: Record<PartId, string> = {
  settings: 'Settings',
  shortcuts: 'Shortcuts',
  plugins: 'Plugins',
  bots: 'Bots',
  skills: 'Bot skills',
  memory: 'Bot memory'
}

/** One bot or plugin that can be turned off on its own inside a part. */
export type PartGroup = {
  id: string
  label: string
  isOn: boolean
  note?: string
  /** Something to act on, shown in full on its own line. */
  warning?: string
}

export type PartState = {
  id: PartId
  isOn: boolean
  /** How many items the part holds on this computer. */
  count: number
  /** Empty when the part has nothing to pick from. */
  groups: PartGroup[]
}

/** `down` changes this computer, `up` changes the repo, `both` merges and changes both. */
export type ChangeDirection = 'down' | 'up' | 'both'

export type Change = {
  /** Changes with the content on either side. */
  id: string
  /** Stays the same for one item, so an unticked item stays unticked when its content changes. */
  itemId: string
  part: PartId
  direction: ChangeDirection
  label: string
  /** Short: "13 → 14", "+4 −1", "needs approval". */
  detail: string
}

/** What a change does to one side, line by line. */
export type ChangeView = {
  target: 'here' | 'repo'
  lines: { kind: 'added' | 'removed'; text: string }[]
  /** Lines left out because there are too many. */
  hiddenCount: number
  /** Set instead of lines for a picture, another binary file or a value that may be a secret. */
  note?: string
}

export type Skip =
  | { id: string; part: PartId; label: string; reason: 'conflict'; here: string; repo: string }
  | { id: string; part: PartId; label: string; reason: 'secret'; file: string; line: number }
  | { id: string; part: PartId; label: string; reason: 'failed'; message: string }

/** A step only the person can do. */
export type Todo = {
  id: string
  kind: 'approvePlugin' | 'reinstallPlugin' | 'createBot' | 'addPicture' | 'signInTool'
  label: string
  /** What to do, one or two short sentences. */
  help: string
  /** An https page the panel opens. */
  url?: string
  /** True when `file.reveal` can show a file for it. */
  hasFile?: boolean
}

export type SettingsFileState = {
  /** `unknown` until the first check that may write. */
  status: 'on' | 'off' | 'unknown'
  /** `manual`: this system has no button, the panel shows `steps`. */
  control: 'button' | 'manual'
  /** True once this plugin added its login file, so it can be undone. */
  isManaged: boolean
  /** True after turning on or off, until Orca was restarted. */
  shouldRestart: boolean
  steps: string[]
}

/** `publicPages`: private, but its GitHub Pages site can be public. `moved`: another owner or name. */
export type StopReason = 'public' | 'publicPages' | 'moved' | 'unverified' | 'missing'

export type AppState =
  | { status: 'signedOut'; command: string; reason: 'ghMissing' | 'notSignedIn' }
  | {
      status: 'notConnected'
      login: string
      suggestedName: string
      /** A private repo of this name that already holds synced data. */
      found: { fullName: string; syncedAt: number | null } | null
    }
  | { status: 'stopped'; repo: string; login: string; reason: StopReason; url: string }
  | {
      status: 'ready'
      repo: string
      login: string
      syncedAt: number | null
      parts: PartState[]
      changes: Change[]
      skips: Skip[]
      todos: Todo[]
      settingsFile: SettingsFileState
    }

/**
 * Orca turns codes it does not know into `action_failed` before the panel sees them, so every error
 * with one of these also starts its message with it: "stale_check: The list changed. Check again."
 * The panel reads the code from the message, not from `error.code`.
 */
export const SYNC_ERROR_CODES = [
  'invalid_name',
  'repo_exists',
  'repo_not_private',
  'repo_has_pages',
  'repo_not_empty',
  'repo_not_found',
  'stale_check',
  'busy',
  'git_failed',
  'not_supported',
  'settings_file_failed'
] as const
export type SyncErrorCode = (typeof SYNC_ERROR_CODES)[number]

declare module 'orca' {
  interface PluginRequests {
    /** Reads only: never writes to this computer's Orca files or to the repo. */
    'sync.check': { output: AppState }
    /** Change ids hold the content on both sides, so only what was shown is applied. */
    'sync.apply': { input: { changeIds: string[] }; output: AppState }
    /** The lines behind one change of the last check. */
    'change.view': { input: { id: string }; output: { views: ChangeView[] } }
    /** Creates a private repo on the signed-in account and connects to it. */
    'repo.create': { input: { name: string }; output: AppState }
    /** `owner/name` or `name`. */
    'repo.connect': { input: { repo: string }; output: AppState }
    /** Forgets the repo on this computer; the repo itself is untouched. */
    'repo.disconnect': { output: AppState }
    'selection.set': { input: { part: PartId; group?: string; isOn: boolean }; output: AppState }
    'settingsFile.set': { input: { isOn: boolean }; output: AppState }
    /** Finds out whether Orca uses the file. Renames one setting in it for a moment, so only on a press. */
    'settingsFile.check': { output: AppState }
    /** Shows the file behind a skip or a to-do in Finder / the file manager. */
    'file.reveal': { input: { id: string }; output: { ok: true } }
  }
}
