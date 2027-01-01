import { join } from 'node:path'

import type { ApplyOutcome, SyncContext, SyncItem, SyncPart } from '../../part'
import { toBytes } from '../../repo'
import {
  applyToBots,
  describeBotItem,
  describeTextChange,
  findBlockedBots,
  findHomeFile,
  findHomeFiles,
  findRegularFile,
  isTextItem,
  LEFT_OUT,
  MAX_FILE_BYTES,
  readFromBots,
  readHomeFile,
  readTextInHome,
  replaceHomeFile,
  REPO_CLONE,
  splitBotKey
} from '../bot-homes'
import type { ApplyTarget, BotRead, FindLeftOut, LocalBot } from '../bot-homes'
import { isBotPicture, MAX_PICTURE_BYTES } from './utils/picture'
import {
  describeToolSetup,
  describeToolsChange,
  findMissingTools,
  hasSameTools,
  mergeTools,
  parseTools,
  printTools,
  readOrcaTools
} from './utils/tools'
import type { Tool } from './utils/tools'

const BOT_FILES = ['about.json', 'SOUL.md', 'tools.json', 'avatar.png'] as const
type BotFile = (typeof BOT_FILES)[number]

const ORCA_TOOLS_PATH = ['.orca', 'bot-tools.json']
const UPLOADED_AVATAR = 'upload:'

function toBotFile(path: string[]): BotFile | null {
  return path.length === 1 ? (BOT_FILES.find((file) => file === path[0]) ?? null) : null
}

const botFileOfKey = (key: string): BotFile | null => toBotFile(splitBotKey(key)?.path ?? [])

function labelOf(params: { name: string; path: string[] }): string {
  const file = toBotFile(params.path)
  switch (file) {
    case 'about.json':
      return `${params.name} name`
    case 'SOUL.md':
      return `${params.name} instructions`
    case 'tools.json':
      return `${params.name} tools`
    case 'avatar.png':
      return `${params.name} picture`
    case null:
      return `${params.name}: ${params.path.join('/')}`
    default:
      return file satisfies never
  }
}

/** `unreadable`: there is a file, but not one that can be trusted. */
async function readLocalTools(home: string): Promise<Tool[] | 'unreadable'> {
  const target = { root: home, path: ORCA_TOOLS_PATH }
  if (!(await findRegularFile(target))) return []
  const bytes = await readHomeFile({ ...target, maxBytes: MAX_FILE_BYTES })
  return (bytes && readOrcaTools(bytes.toString('utf8'))) ?? 'unreadable'
}

async function readBot(bot: LocalBot): Promise<BotRead> {
  const items: SyncItem[] = []
  const notes: string[] = []
  const add = (params: { file: BotFile } & Pick<SyncItem, 'content' | 'encoding'>): void => {
    const { file, content, encoding } = params
    const label = labelOf({ name: bot.name, path: [file] })
    items.push({ key: `${bot.slug}/${file}`, label, group: bot.slug, content, encoding })
  }
  const about = `${JSON.stringify({ name: bot.name }, null, 2)}\n`
  add({ file: 'about.json', content: about, encoding: 'utf8' })

  const soul = await readTextInHome({ root: bot.home, path: ['SOUL.md'] })
  if (soul.status === 'read') {
    add({ file: 'SOUL.md', content: soul.text, encoding: 'utf8' })
  } else if (soul.status === 'leftOut') {
    notes.push('SOUL.md is left out: it is a link, over 1 MB or not text.')
  }

  const tools = await readLocalTools(bot.home)
  if (tools === 'unreadable') notes.push('Its tools are left out: the tools file cannot be read.')
  else if (tools.length > 0) add({ file: 'tools.json', content: printTools(tools), encoding: 'utf8' })

  const { avatar } = bot.record
  if (typeof avatar === 'string' && avatar.startsWith(UPLOADED_AVATAR)) {
    const path = ['avatar.png']
    const picture = await readHomeFile({ root: bot.home, path, maxBytes: MAX_PICTURE_BYTES })
    if (picture && isBotPicture(picture)) {
      add({ file: 'avatar.png', content: picture.toString('base64'), encoding: 'base64' })
    }
  }
  return { items, note: notes.join(' ') }
}

const findLeftOut: FindLeftOut = async ({ bot, files }) => {
  const soul = await readTextInHome({ root: bot.home, path: ['SOUL.md'] })
  const tools = await readLocalTools(bot.home)
  return files.filter(({ path, item }) => {
    const file = toBotFile(path)
    return (
      (file === 'SOUL.md' && (soul.status === 'leftOut' || !isTextItem(item))) ||
      (file === 'tools.json' && (tools === 'unreadable' || !parseTools(item.content)))
    )
  })
}

async function applyTools(params: ApplyTarget): Promise<ApplyOutcome[]> {
  const { bot, item, context } = params
  const wanted = parseTools(item.content)
  if (!wanted) throw new Error('The tools list in the repo cannot be read.')
  const present = await readLocalTools(bot.home)
  if (present === 'unreadable') throw new Error("This bot's tools file cannot be read.")
  const missing = findMissingTools({ wanted, present })
  if (missing.length === 0) return [{ key: item.key, status: 'applied' }]
  return missing.map((tool) => {
    const hasOther = present.some(({ name }) => name === tool.name)
    return {
      key: item.key,
      status: 'needsYou',
      todo: {
        id: `signInTool:${bot.slug}:${tool.name}`,
        kind: 'signInTool',
        label: `Add ${tool.name} to ${bot.name}`,
        help: describeToolSetup({ tool, botName: bot.name, hasOther, platform: context.platform })
      }
    }
  })
}

function applyPicture(params: { bot: LocalBot; item: SyncItem }): ApplyOutcome[] {
  const { bot, item } = params
  if (!isBotPicture(toBytes(item))) throw new Error('The picture in the repo is not one Orca can use.')
  return [
    {
      key: item.key,
      status: 'needsYou',
      todo: {
        id: `addPicture:${bot.slug}`,
        kind: 'addPicture',
        label: `Add the picture of ${bot.name}`,
        help: `Show the file, then upload it as the picture in the settings of ${bot.name}.`,
        hasFile: true
      }
    }
  ]
}

async function applySoul(params: ApplyTarget): Promise<ApplyOutcome[]> {
  const { bot, item, path, expected } = params
  if (!isTextItem(item)) {
    throw new Error('SOUL.md in the repo is over 1 MB or not text.')
  }
  const target = { root: bot.home, path }
  const { status } = await readTextInHome(target)
  if (status === 'leftOut') throw new Error(LEFT_OUT)
  await replaceHomeFile({ ...target, bytes: toBytes(item), expected })
  return [{ key: item.key, status: 'applied' }]
}

async function applyOne(params: ApplyTarget): Promise<ApplyOutcome[]> {
  const { bot, item, path } = params
  const file = toBotFile(path)
  switch (file) {
    case 'about.json':
      return [{ key: item.key, status: 'applied' }]
    case 'SOUL.md':
      return applySoul(params)
    case 'tools.json':
      return applyTools(params)
    case 'avatar.png':
      return applyPicture({ bot, item })
    case null:
      throw new Error('This file is not one that syncs.')
    default:
      return file satisfies never
  }
}

async function localPath(params: { context: SyncContext; key: string }): Promise<string | null> {
  const { context, key } = params
  const file = botFileOfKey(key)
  if (file === null || file === 'about.json') return null
  if (file === 'avatar.png') {
    const root = join(context.home, ...REPO_CLONE)
    return (await findRegularFile({ root, path: ['bots', ...key.split('/')] }))?.path ?? null
  }
  const path = file === 'tools.json' ? ORCA_TOOLS_PATH : [file]
  return findHomeFile({ context, key, toHomePath: () => path })
}

export const botsPart: SyncPart = {
  id: 'bots',
  isOnByDefault: true,
  storage: 'files',
  deletes: 'none',
  readLocal: (context) => readFromBots({ context, readBot }),
  isKnownRepoItem: ({ key }) => botFileOfKey(key) !== null,
  describeRepoItem: ({ key }) => describeBotItem({ key, labelOf }),
  describeChange: ({ key, before, after }) => {
    const file = botFileOfKey(key)
    if (file === 'tools.json') return describeToolsChange({ before, after })
    if (file === 'avatar.png') return 'new'
    return describeTextChange({ before, after })
  },
  merge: ({ key, here, repo }) => (botFileOfKey(key) === 'tools.json' ? mergeTools({ here, repo }) : null),
  isSame: ({ key, here, repo }) => {
    const file = botFileOfKey(key)
    if (file === 'tools.json') return hasSameTools({ here, repo })
    // Orca encodes a picture again, so a later one is not carried over: both computers would push
    // theirs forever. The name is only there for a computer without the bot.
    return file === 'about.json' || file === 'avatar.png'
  },
  findBlocked: (params) => findBlockedBots({ ...params, findLeftOut }),
  backupPaths: ({ context, keys }) =>
    findHomeFiles({ context, keys, toHomePath: ({ path }) => (toBotFile(path) === 'SOUL.md' ? path : null) }),
  apply: ({ context, inputs }) => applyToBots({ context, inputs, applyOne }),
  localPath
}
