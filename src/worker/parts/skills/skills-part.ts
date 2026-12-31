import type { ChangeDirection } from '../../../protocol'
import type { ApplyOutcome, SyncItem, SyncPart } from '../../part'
import { readBytes, toBytes } from '../../repo'
import {
  applyToBots,
  describeBotItem,
  describeTextChange,
  findBlockedBots,
  findHomeFile,
  findHomeFiles,
  findRegularFile,
  hasLinkInWay,
  isSafeSegment,
  LEFT_OUT,
  listHomeFolder,
  MAX_FILE_BYTES,
  readFromBots,
  readHomeFile,
  replaceHomeFile,
  splitBotKey
} from '../bot-homes'
import type { ApplyTarget, BotKey, BotRead, FindLeftOut, LocalBot } from '../bot-homes'

const SKILLS_FOLDER = 'skills'
const MAX_FILES = 200
const SKIPPED_NAMES = new Set(['.DS_Store', '.git'])
const KEY_FILE = /^(?:\.env(?:\..*)?|.*\.(?:pem|key)|id_[\w-]+(?:\.pub)?)$/i
/** A file directly in skills/ belongs to no skill. */
const MIN_PATH_LENGTH = 2
const BASE64_LINE = /^[A-Za-z0-9+/]{40,}={0,2}$/

type Listing = {
  files: string[][]
  links: number
  large: number
  keys: number
  unnamed: number
  isCut: boolean
}

/** The files of every skill, in a fixed order, as paths under skills/. */
async function listSkillFiles(home: string): Promise<Listing> {
  const listing: Listing = { files: [], links: 0, large: 0, keys: 0, unnamed: 0, isCut: false }
  const visit = async (folder: string[]): Promise<void> => {
    for (const entry of await listHomeFolder({ root: home, path: [SKILLS_FOLDER, ...folder] })) {
      if (listing.isCut) return
      const path = [...folder, entry.name]
      if (SKIPPED_NAMES.has(entry.name)) continue
      if (entry.isSymbolicLink()) {
        listing.links += 1
      } else if (KEY_FILE.test(entry.name)) {
        listing.keys += 1
      } else if (!isSafeSegment(entry.name)) {
        listing.unnamed += 1
      } else if (entry.isDirectory()) {
        await visit(path)
      } else if (entry.isFile() && path.length >= MIN_PATH_LENGTH) {
        const file = await findRegularFile({ root: home, path: [SKILLS_FOLDER, ...path] })
        if (!file) continue
        if (file.size > MAX_FILE_BYTES) listing.large += 1
        else if (listing.files.length === MAX_FILES) listing.isCut = true
        else listing.files.push(path)
      }
    }
  }
  await visit([])
  return listing
}

const count = (params: { total: number; noun: string; suffix?: string }): string[] =>
  params.total === 0
    ? []
    : [`${params.total} ${params.noun}${params.total === 1 ? '' : 's'}${params.suffix ?? ''}`]

function noteOf(listing: Listing): string {
  const leftOut = [
    ...count({ total: listing.links, noun: 'link' }),
    ...count({ total: listing.large, noun: 'file', suffix: ' over 1 MB' }),
    ...count({ total: listing.keys, noun: 'file', suffix: ' that can hold keys' }),
    ...count({ total: listing.unnamed, noun: 'name', suffix: ' that not every system allows' })
  ]
  return [
    leftOut.length > 0 ? `Left out: ${leftOut.join(', ')}.` : '',
    listing.isCut ? `Only the first ${MAX_FILES} files sync.` : ''
  ]
    .filter(Boolean)
    .join(' ')
}

function labelOf(params: { name: string; path: string[] }): string {
  const [skill = '', ...rest] = params.path
  return `${params.name} skill: ${skill} (${rest.join('/')})`
}

async function readBot(bot: LocalBot): Promise<BotRead> {
  const listing = await listSkillFiles(bot.home)
  const items: SyncItem[] = []
  for (const path of listing.files) {
    const target = { root: bot.home, path: [SKILLS_FOLDER, ...path], maxBytes: MAX_FILE_BYTES }
    const bytes = await readHomeFile(target)
    if (!bytes) continue
    items.push({
      key: `${bot.slug}/${path.join('/')}`,
      label: labelOf({ name: bot.name, path }),
      group: bot.slug,
      ...readBytes(bytes)
    })
  }
  return { items, note: noteOf(listing) }
}

const toHomePath = ({ path }: Pick<BotKey, 'path'>): string[] | null =>
  path.length >= MIN_PATH_LENGTH && !path.some((name) => KEY_FILE.test(name))
    ? [SKILLS_FOLDER, ...path]
    : null

/** Files that are there but not in the listing: their text was never compared with the repo's. */
const findLeftOut: FindLeftOut = async ({ bot, files }) => {
  const listed = new Set((await listSkillFiles(bot.home)).files.map((file) => file.join('/')))
  const leftOut: typeof files = []
  for (const file of files) {
    const name = file.path.join('/')
    const target = { root: bot.home, path: [SKILLS_FOLDER, ...file.path] }
    const isThere = (await findRegularFile(target)) !== null || (await hasLinkInWay(target))
    const isLarge = toBytes(file.item).length > MAX_FILE_BYTES
    if (isLarge || (isThere && !listed.has(name))) leftOut.push(file)
  }
  return leftOut
}

async function applyOne(params: ApplyTarget): Promise<ApplyOutcome[]> {
  const { bot, item, path, expected } = params
  const target = toHomePath({ path })
  if (!target) throw new Error('This file is not one that syncs.')
  const bytes = toBytes(item)
  if (bytes.length > MAX_FILE_BYTES) throw new Error('This file is over 1 MB.')
  if ((await findLeftOut({ bot, files: [{ path, item }] })).length > 0) throw new Error(LEFT_OUT)
  await replaceHomeFile({ root: bot.home, path: target, bytes, expected })
  return [{ key: item.key, status: 'applied' }]
}

function describeChange(params: {
  before: string | null
  after: string | null
  direction: ChangeDirection
}): string {
  const { before, after, direction } = params
  if (before === null) {
    const isScriptHere = direction === 'down' && after?.startsWith('#!')
    return isScriptHere ? 'new, not executable' : 'new'
  }
  // Only the text is known here; other files arrive as one base64 line.
  if (BASE64_LINE.test(before) || (after !== null && BASE64_LINE.test(after))) return 'changed'
  return describeTextChange({ before, after })
}

export const skillsPart: SyncPart = {
  id: 'skills',
  isOnByDefault: false,
  storage: 'files',
  deletes: 'none',
  readLocal: (context) => readFromBots({ context, readBot }),
  isKnownRepoItem: ({ key }) => {
    const parsed = splitBotKey(key)
    return parsed !== null && toHomePath(parsed) !== null
  },
  describeRepoItem: ({ key }) => describeBotItem({ key, labelOf }),
  describeChange,
  findBlocked: (params) => findBlockedBots({ ...params, findLeftOut }),
  backupPaths: ({ context, keys }) => findHomeFiles({ context, keys, toHomePath }),
  apply: ({ context, inputs }) => applyToBots({ context, inputs, applyOne }),
  localPath: ({ context, key }) => findHomeFile({ context, key, toHomePath })
}
