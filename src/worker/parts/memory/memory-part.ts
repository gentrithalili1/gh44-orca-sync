import type { ApplyOutcome, SyncItem, SyncPart } from '../../part'
import { toBytes } from '../../repo'
import {
  applyToBots,
  describeBotItem,
  describeTextChange,
  findBlockedBots,
  findHomeFile,
  findHomeFiles,
  isSafeSegment,
  isTextItem,
  LEFT_OUT,
  listHomeFolder,
  readFromBots,
  readTextInHome,
  replaceHomeFile,
  splitBotKey,
  writeHomeFile
} from '../bot-homes'
import type { ApplyTarget, BotKey, BotRead, FindLeftOut, LocalBot } from '../bot-homes'
import { hasSameMemory, mergeMemory } from './utils/merge-memory'

const MEMORY_FILE = 'MEMORY.md'
const NOTES_FOLDER = 'memory'
const TOPICS = 'topics'
const NOTE_ENDING = '.md'
const MERGE_ATTEMPTS = 3
/** What is left of a file that is not text once it was read as text. */
const DAMAGED = /[\0\uFFFD]/

const isNoteName = (name: string): boolean =>
  isSafeSegment(name) && name.endsWith(NOTE_ENDING) && name.length > NOTE_ENDING.length

const isMemoryFile = (path: string[]): boolean => path.length === 1 && path[0] === MEMORY_FILE

const isMemoryKey = (key: string): boolean => isMemoryFile(splitBotKey(key)?.path ?? [])

function toHomePath({ path }: Pick<BotKey, 'path'>): string[] | null {
  if (isMemoryFile(path)) return path
  const [folder, name, ...rest] = path
  const isNote = folder === TOPICS && name !== undefined && rest.length === 0 && isNoteName(name)
  return isNote ? [NOTES_FOLDER, name] : null
}

function labelOf(params: { name: string; path: string[] }): string {
  if (isMemoryFile(params.path)) return `${params.name} memory`
  return `${params.name} note: ${(params.path.at(-1) ?? '').slice(0, -NOTE_ENDING.length)}`
}

async function readBot(bot: LocalBot): Promise<BotRead> {
  const folder = await listHomeFolder({ root: bot.home, path: [NOTES_FOLDER] })
  const notes = folder.filter((entry) => entry.isFile() && isNoteName(entry.name))
  const paths = [[MEMORY_FILE], ...notes.map((entry) => [TOPICS, entry.name])]
  const items: SyncItem[] = []
  const leftOut: string[] = []
  for (const path of paths) {
    const target = { root: bot.home, path: toHomePath({ path }) ?? [] }
    const read = await readTextInHome(target)
    if (read.status === 'leftOut') leftOut.push(path.at(-1) ?? '')
    if (read.status !== 'read') continue
    items.push({
      key: `${bot.slug}/${path.join('/')}`,
      label: labelOf({ name: bot.name, path }),
      group: bot.slug,
      content: read.text,
      encoding: 'utf8'
    })
  }
  const note = leftOut.length > 0 ? `Left out, a link, over 1 MB or not text: ${leftOut.join(', ')}.` : ''
  return { items, note }
}

const findLeftOut: FindLeftOut = async ({ bot, files }) => {
  const leftOut: typeof files = []
  for (const file of files) {
    const target = toHomePath(file)
    const read = target && (await readTextInHome({ root: bot.home, path: target }))
    if (read?.status === 'leftOut' || !isTextItem(file.item)) leftOut.push(file)
  }
  return leftOut
}

/** The bot may save a fact at any time. Lines never leave this file through a sync, so both are kept. */
async function mergeIntoFile(params: { root: string; path: string[]; text: string }): Promise<void> {
  const { text, ...target } = params
  for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt += 1) {
    const current = await readTextInHome(target)
    if (current.status === 'leftOut') throw new Error(LEFT_OUT)
    const isThere = current.status === 'read'
    const bytes = Buffer.from(isThere ? mergeMemory({ here: text, repo: current.text }) : text)
    if (await writeHomeFile({ ...target, bytes, expected: isThere ? Buffer.from(current.text) : null }))
      return
  }
  throw new Error('The bot keeps changing its memory. Check again.')
}

async function applyOne(params: ApplyTarget): Promise<ApplyOutcome[]> {
  const { bot, item, expected } = params
  const path = toHomePath({ path: params.path })
  if (!path) throw new Error('This file is not one that syncs.')
  if (!isTextItem(item)) throw new Error('This file is over 1 MB or not text.')
  const bytes = toBytes(item)
  const target = { root: bot.home, path }
  if (isMemoryFile(path)) {
    await mergeIntoFile({ ...target, text: bytes.toString('utf8') })
  } else {
    if ((await readTextInHome(target)).status === 'leftOut') throw new Error(LEFT_OUT)
    await replaceHomeFile({ ...target, bytes, expected })
  }
  return [{ key: item.key, status: 'applied' }]
}

export const memoryPart: SyncPart = {
  id: 'memory',
  isOnByDefault: false,
  storage: 'files',
  deletes: 'none',
  readLocal: (context) => readFromBots({ context, readBot }),
  isKnownRepoItem: ({ key }) => {
    const parsed = splitBotKey(key)
    return parsed !== null && toHomePath(parsed) !== null
  },
  describeRepoItem: ({ key }) => describeBotItem({ key, labelOf }),
  describeChange: describeTextChange,
  merge: ({ key, here, repo }) =>
    isMemoryKey(key) && !DAMAGED.test(repo) ? mergeMemory({ here, repo }) : null,
  isSame: ({ key, here, repo }) => isMemoryKey(key) && hasSameMemory({ here, repo }),
  findBlocked: (params) => findBlockedBots({ ...params, findLeftOut }),
  backupPaths: ({ context, keys }) => findHomeFiles({ context, keys, toHomePath }),
  apply: ({ context, inputs }) => applyToBots({ context, inputs, applyOne }),
  localPath: ({ context, key }) => findHomeFile({ context, key, toHomePath })
}
