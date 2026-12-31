import type { ChangeDirection, PartId, Todo } from '../protocol'

/** Everything outside the plugin, passed in so tests can replace it. */
export type SyncContext = {
  /** The person's home folder. Never call os.homedir() in a part. */
  home: string
  platform: NodeJS.Platform
  /** Names the running Orca app; a different value means Orca was restarted. */
  hostId: string
  /** Runs a program without a shell; never throws on a non-zero exit. */
  run: (params: RunParams) => Promise<RunResult>
  /** Own JSON storage, kept per computer. */
  store: {
    get: (key: string) => Promise<unknown>
    set: (params: { key: string; value: unknown }) => Promise<void>
  }
  log: (message: string) => void
}

export type RunParams = {
  program: 'gh' | 'git' | 'orca' | 'launchctl' | 'open' | 'explorer' | 'xdg-open'
  args: string[]
  cwd?: string
  timeoutMs?: number
}
export type RunResult = { code: number; stdout: string; stderr: string }

/** One thing that syncs: a setting, a plugin, a bot file. */
export type SyncItem = {
  /** Stable on every computer. For a `files` part it is the path under `<part>/` in the repo, with `/`. */
  key: string
  label: string
  /** The bot or plugin it belongs to, matching a group id. */
  group?: string
  content: string
  encoding: 'utf8' | 'base64'
}

export type LocalGroup = { id: string; label: string; note?: string; warning?: string }

export type LocalRead = {
  items: SyncItem[]
  groups: LocalGroup[]
  /** `downloadOnly`: what is here can't be trusted, so nothing is uploaded or seen as deleted. */
  access: 'full' | 'downloadOnly'
  /**
   * Set when this part can't be read at all, in one or two short sentences with what to do. The
   * engine then offers no change for the part in either direction, keeps its saved state and to-dos,
   * and shows one `failed` skip with this text.
   */
  problem?: string
}

export type ApplyInput = {
  /** Null removes the item from this computer; only sent when `deletes` is `both`. */
  key: string
  item: SyncItem | null
  /** What was here when the change was shown; null when there was nothing. Refuse to write over anything else. */
  expected: Pick<SyncItem, 'content' | 'encoding'> | null
}

export type ApplyOutcome =
  | { key: string; status: 'applied' }
  /** One key may return several of these, each with its own todo id; all are kept. */
  | { key: string; status: 'needsYou'; todo: Todo }
  | { key: string; status: 'failed'; message: string }

export type SyncPart = {
  id: PartId
  isOnByDefault: boolean
  /** `json`: one `<part>.json` map of key to parsed JSON content. `files`: one file per item. */
  storage: 'json' | 'files'
  /**
   * `both`: a delete carries over. `uploadOnly`: a delete here removes it from the repo, a delete in
   * the repo changes nothing here. `none`: deletes never carry over.
   */
  deletes: 'both' | 'uploadOnly' | 'none'
  readLocal: (context: SyncContext) => Promise<LocalRead>
  /** Label and group of an item that is only in the repo. */
  describeRepoItem: (params: { key: string; content: string }) => { label: string; group?: LocalGroup }
  /**
   * False for a repo item this version does not know or can not use. It is left out both ways and
   * stays in the repo untouched.
   */
  isKnownRepoItem?: (params: { key: string; content: string }) => boolean
  /** Short text for a change; `before` and `after` are null when missing. */
  describeChange: (params: {
    key: string
    direction: ChangeDirection
    before: string | null
    after: string | null
  }) => string
  /** A combined value when both sides may be kept, or null to compare normally. */
  merge?: (params: { key: string; here: string; repo: string }) => string | null
  /** True when a difference between two existing values does not matter. Asked before `merge`. */
  isSame?: (params: { key: string; here: string; repo: string }) => boolean
  /** Items that can't be applied here yet, by key; they become to-dos instead of changes. */
  findBlocked?: (params: { context: SyncContext; items: SyncItem[] }) => Promise<Map<string, Todo>>
  /** Files to copy into the backup before `apply`. Absolute paths; missing ones are ignored. */
  backupPaths: (params: { context: SyncContext; keys: string[] }) => Promise<string[]>
  apply: (params: { context: SyncContext; inputs: ApplyInput[] }) => Promise<ApplyOutcome[]>
  /** The local file behind an item, for `file.reveal`. */
  localPath?: (params: { context: SyncContext; key: string }) => Promise<string | null>
}
