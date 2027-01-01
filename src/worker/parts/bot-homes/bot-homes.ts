import { join } from 'node:path'

import type { Todo } from '../../../protocol'
import type { ApplyInput, ApplyOutcome, LocalGroup, LocalRead, SyncContext, SyncItem } from '../../part'
import { createSyncError, isRecord, parseJson } from '../../safety'
import { findRegularFile, listHomeFolder, readHomeFile } from './home-files'
import { isBotSlug, labelOfSlug, splitBotKey, toBotSlug } from './utils/bot-keys'
import type { BotKey } from './utils/bot-keys'
import { MAX_FILE_BYTES } from './utils/content'

/** The plugin's clone of the data repo, under the person's home folder. */
export const REPO_CLONE = ['.gh44-orca-sync', 'repo'] as const
const BOTS_FOLDER = ['.orca', 'bots'] as const
const LIST_TIMEOUT_MS = 20_000
/** Long enough for the three bot parts of one check to share a list. */
const LIST_SHARED_MS = 3000
const MAX_NAME_LENGTH = 64
const LIST_PROBLEM = 'Bots cannot be read. Open Orca, then check again.'
const BACKUP_PROBLEM = 'Bots cannot be read, so nothing was changed. Open Orca, then try again.'
const LEFT_OUT_HELP =
  'A file, here or in the repo, is a link, over 1 MB, unreadable or past the file limit, so it does not sync. Fix or remove it, then check again.'
const CREATE_HELP = 'Create it with New bot, using this exact name. Then sync again.'
const UNKNOWN_NAME_HELP =
  "This bot's exact name is not in the repo yet. Turn on Bots on the computer that has it and sync there first."

const NO_FOLDER = 'Its folder in ~/.orca/bots is missing on this computer. Restore it, then check again.'
const TWO_FOLDERS = 'Two folders in ~/.orca/bots hold this bot. Remove the copy, then check again.'

export type LocalBot = { name: string; slug: string; home: string; record: Record<string, unknown> }

/** `noHome`: Orca has the bot, but its folder is missing or can't be told apart. */
export type Bot =
  | ({ status: 'ready' } & LocalBot)
  | { status: 'noHome'; name: string; slug: string; problem: string }

export type ApplyTarget = {
  context: SyncContext
  bot: LocalBot
  item: SyncItem
  path: string[]
  expected: ApplyInput['expected']
}

type ListedBot = { id: string; name: string }

export type BotRead = { items: SyncItem[]; note?: string }

type BotList = { status: 'failed' } | { status: 'read'; bots: Bot[] }
type BotFolder = { home: string; record: Record<string, unknown> }

/** Exact names by slug, for labels: a key alone gives only a close name for a marked slug. */
const exactNames = new Map<string, string>()

const nameOfSlug = (slug: string): string => exactNames.get(slug) ?? labelOfSlug(slug)

/** Keeps a name only when it belongs to the slug, so a repo file can't mislabel a bot. */
function rememberName(params: { slug: string; text: string }): void {
  const about = parseJson(params.text)
  const name = isRecord(about) ? about.name : undefined
  if (isBotName(name) && toBotSlug(name) === params.slug) exactNames.set(params.slug, name)
}

function isBotName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_NAME_LENGTH &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(value)
  )
}

/** Null when Orca's answer can't be trusted. Bots on other computers are left out. */
async function listOrcaBots(context: SyncContext): Promise<ListedBot[] | null> {
  const args = ['bot', 'list', '--json']
  let stdout: string
  try {
    const result = await context.run({ program: 'orca', args, timeoutMs: LIST_TIMEOUT_MS })
    if (result.code !== 0) return null
    stdout = result.stdout
  } catch {
    context.log('Could not run orca bot list')
    return null
  }
  const reply = parseJson(stdout)
  if (!isRecord(reply) || reply.ok !== true || !isRecord(reply.result)) return null
  const rows = reply.result.bots
  if (!Array.isArray(rows)) return null
  const bots: ListedBot[] = []
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || typeof row.name !== 'string') return null
    if (row.server === undefined) bots.push({ id: row.id, name: row.name })
  }
  return bots
}

type SharedList = { startedAt: number; list: Promise<ListedBot[] | null> }
const sharedLists = new WeakMap<SyncContext, SharedList>()

/** Asks Orca again when `isFresh`, or when the last answer is old or failed. */
async function getOrcaBots(params: { context: SyncContext; isFresh: boolean }): Promise<ListedBot[] | null> {
  const { context, isFresh } = params
  const shared = sharedLists.get(context)
  if (shared && !isFresh && Date.now() - shared.startedAt < LIST_SHARED_MS) return shared.list
  const next = { startedAt: Date.now(), list: listOrcaBots(context) }
  sharedLists.set(context, next)
  const bots = await next.list
  if (!bots && sharedLists.get(context) === next) sharedLists.delete(context)
  return bots
}

async function readBotFolders(context: SyncContext): Promise<Map<string, BotFolder[]>> {
  const root = join(context.home, ...BOTS_FOLDER)
  const folders = new Map<string, BotFolder[]>()
  for (const entry of await listHomeFolder({ root, path: [] })) {
    if (!entry.isDirectory()) continue
    const home = join(root, entry.name)
    const bytes = await readHomeFile({ root: home, path: ['bot.json'], maxBytes: MAX_FILE_BYTES })
    const record = bytes ? parseJson(bytes.toString('utf8')) : undefined
    if (!isRecord(record) || typeof record.id !== 'string') continue
    folders.set(record.id, [...(folders.get(record.id) ?? []), { home, record }])
  }
  return folders
}

async function readBots(params: { context: SyncContext; isFresh: boolean }): Promise<BotList> {
  const listed = await getOrcaBots(params)
  if (!listed) return { status: 'failed' }
  const folders = await readBotFolders(params.context)
  const bots = listed.map(({ id, name }): Bot => {
    const slug = toBotSlug(name)
    exactNames.set(slug, name)
    const [folder, ...others] = folders.get(id) ?? []
    if (!folder) return { status: 'noHome', name, slug, problem: NO_FOLDER }
    // Nothing says which of two folders with one id Orca uses.
    if (others.length > 0) return { status: 'noHome', name, slug, problem: TWO_FOLDERS }
    return { status: 'ready', name, slug, ...folder }
  })
  return { status: 'read', bots }
}

/** Learns exact names from about.json files the repo already holds. */
async function readRepoNames(params: { context: SyncContext; slugs: string[] }): Promise<void> {
  const root = join(params.context.home, ...REPO_CLONE)
  for (const slug of params.slugs) {
    if (!isBotSlug(slug)) continue
    const path = ['bots', slug, 'about.json']
    const bytes = await readHomeFile({ root, path, maxBytes: MAX_FILE_BYTES })
    if (bytes) rememberName({ slug, text: bytes.toString('utf8') })
  }
}

/** `readLocal` of a bot part: `readBot` gives one bot's items. */
export async function readFromBots(params: {
  context: SyncContext
  readBot: (bot: LocalBot) => Promise<BotRead>
}): Promise<LocalRead> {
  const { context, readBot } = params
  const list = await readBots({ context, isFresh: false })
  if (list.status === 'failed') {
    return { items: [], groups: [], access: 'downloadOnly', problem: LIST_PROBLEM }
  }
  const items: SyncItem[] = []
  const groups: LocalGroup[] = []
  for (const bot of list.bots) {
    const { slug, name } = bot
    const read = bot.status === 'ready' ? await readBot(bot) : { items: [], note: bot.problem }
    items.push(...read.items)
    groups.push({ id: slug, label: name, ...(read.note ? { note: read.note } : {}) })
  }
  const clone = join(context.home, ...REPO_CLONE)
  const repoBots = await listHomeFolder({ root: clone, path: ['bots'] })
  await readRepoNames({ context, slugs: repoBots.map((entry) => entry.name) })
  return { items, groups, access: 'full' }
}

/** Label and group of an item: `labelOf` gets the bot's name and the path under it. */
export function describeBotItem(params: {
  key: string
  labelOf: (target: { name: string; path: string[] }) => string
}): { label: string; group?: LocalGroup } {
  const parsed = splitBotKey(params.key)
  if (!parsed) return { label: params.key }
  const name = nameOfSlug(parsed.slug)
  return { label: params.labelOf({ name, path: parsed.path }), group: { id: parsed.slug, label: name } }
}

type RepoFile = { path: string[]; item: SyncItem }

/** Those of `files` that can't be written: the file here is left out of the sync, or the repo's is unusable. */
export type FindLeftOut = (params: { bot: LocalBot; files: RepoFile[] }) => Promise<RepoFile[]>

/** To-dos for items of a bot that is not in Orca here, and of files or folders that can't be used. */
export async function findBlockedBots(params: {
  context: SyncContext
  items: SyncItem[]
  findLeftOut: FindLeftOut
}): Promise<Map<string, Todo>> {
  const { context, items, findLeftOut } = params
  const blocked = new Map<string, Todo>()
  const list = await readBots({ context, isFresh: false })
  if (list.status === 'failed') return blocked
  const known = new Map(list.bots.map((bot) => [bot.slug, bot]))
  const missing = items.flatMap((item) => {
    const slug = splitBotKey(item.key)?.slug
    return slug === undefined || known.has(slug) ? [] : [{ slug, item }]
  })
  for (const { key } of items) {
    const bot = known.get(splitBotKey(key)?.slug ?? '')
    if (bot?.status !== 'noHome') continue
    const { slug, name, problem } = bot
    const label = `Fix the folder of ${name}`
    // No kind fits better, and the panel shows only the label and the help.
    blocked.set(key, { id: `botFolder:${slug}`, kind: 'createBot', label, help: problem })
  }
  for (const bot of list.bots) {
    if (bot.status !== 'ready') continue
    const { slug, name } = bot
    const files = items.flatMap((item) => {
      const parsed = splitBotKey(item.key)
      return parsed?.slug === slug ? [{ path: parsed.path, item }] : []
    })
    const leftOut = files.length > 0 ? await findLeftOut({ bot, files }) : []
    const todo: Todo = {
      id: `leftOut:${slug}`,
      kind: 'createBot',
      label: `Check the files of ${name}`,
      help: LEFT_OUT_HELP
    }
    for (const { item } of leftOut) blocked.set(item.key, todo)
  }
  await readRepoNames({ context, slugs: [...new Set(missing.map(({ slug }) => slug))] })
  for (const { slug, item } of missing) {
    if (item.key === `${slug}/about.json`) rememberName({ slug, text: item.content })
  }
  for (const { slug, item } of missing) {
    const name = nameOfSlug(slug)
    blocked.set(item.key, {
      id: `createBot:${slug}`,
      kind: 'createBot',
      label: `Create ${name}`,
      help: toBotSlug(name) === slug ? CREATE_HELP : UNKNOWN_NAME_HELP
    })
  }
  return blocked
}

/** `apply` of a bot part. What `applyOne` throws becomes a failed outcome. */
export async function applyToBots(params: {
  context: SyncContext
  inputs: ApplyInput[]
  applyOne: (target: ApplyTarget) => Promise<ApplyOutcome[]>
}): Promise<ApplyOutcome[]> {
  const list = await readBots({ context: params.context, isFresh: true })
  const outcomes: ApplyOutcome[] = []
  for (const { key, item, expected } of params.inputs) {
    const fail = (message: string): void => void outcomes.push({ key, status: 'failed', message })
    const parsed = splitBotKey(key)
    if (list.status === 'failed') {
      fail(LIST_PROBLEM)
      continue
    }
    if (!parsed || !item) {
      fail('This file is not one that syncs.')
      continue
    }
    const bot = list.bots.find(({ slug }) => slug === parsed.slug)
    if (bot?.status !== 'ready') {
      fail(bot ? bot.problem : 'This bot is not on this computer.')
      continue
    }
    try {
      outcomes.push(
        ...(await params.applyOne({ context: params.context, bot, item, path: parsed.path, expected }))
      )
    } catch (error) {
      fail(error instanceof Error ? error.message : 'This file could not be written.')
    }
  }
  return outcomes
}

type FileQuery = { context: SyncContext; toHomePath: (key: BotKey) => string[] | null }

async function locateFiles(
  params: FileQuery & { keys: string[] }
): Promise<{ status: 'failed' } | { status: 'read'; files: string[] }> {
  const targets = params.keys.flatMap((key) => {
    const parsed = splitBotKey(key)
    const path = parsed && params.toHomePath(parsed)
    return parsed && path ? [{ slug: parsed.slug, path }] : []
  })
  if (targets.length === 0) return { status: 'read', files: [] }
  const list = await readBots({ context: params.context, isFresh: true })
  if (list.status === 'failed') return list
  const files: string[] = []
  for (const { slug, path } of targets) {
    const bot = list.bots.find((other) => other.slug === slug)
    const file = bot?.status === 'ready' ? await findRegularFile({ root: bot.home, path }) : null
    if (file) files.push(file.path)
  }
  return { status: 'read', files }
}

/**
 * Existing local files behind `keys`, for the backup; `toHomePath` gives null for a key without one.
 * Throws when the bots can't be read, so nothing is written without a backup.
 */
export async function findHomeFiles(params: FileQuery & { keys: string[] }): Promise<string[]> {
  const found = await locateFiles(params)
  if (found.status === 'failed') throw createSyncError({ code: 'not_supported', text: BACKUP_PROBLEM })
  return found.files
}

/** The local file behind one key, or null. */
export async function findHomeFile(params: FileQuery & { key: string }): Promise<string | null> {
  const found = await locateFiles({ ...params, keys: [params.key] })
  return found.status === 'read' ? (found.files[0] ?? null) : null
}
