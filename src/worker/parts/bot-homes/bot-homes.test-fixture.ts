import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type {
  ApplyInput,
  ApplyOutcome,
  RunParams,
  RunResult,
  SyncContext,
  SyncItem,
  SyncPart
} from '../../part'

export type TestBot = {
  name: string
  /** The bot.json fields beside the id and name. */
  record?: Record<string, unknown>
  /** Paths inside the bot's home. */
  files?: Record<string, string | Uint8Array>
  /** Left out of `orca bot list`, like a folder a deleted bot leaves behind. */
  isLeftover?: boolean
}

type TestComputer = {
  context: SyncContext
  logs: string[]
  calls: RunParams[]
  homeOf: (name: string) => string
  read: (params: { name: string; path: string }) => Promise<string>
}

export type TestReply = { reply?: Partial<RunResult>; extraRows?: unknown[] }

/** A computer with `bots`; ids start with `idPrefix`, so two computers never share one. */
export async function createComputer(
  params: TestReply & { bots: TestBot[]; idPrefix?: string }
): Promise<TestComputer> {
  const home = await mkdtemp(join(tmpdir(), 'gh44-bots-'))
  const logs: string[] = []
  const calls: RunParams[] = []
  const folders = new Map<string, string>()
  const rows: unknown[] = [...(params.extraRows ?? [])]
  await mkdir(join(home, '.orca', 'bots'), { recursive: true })
  for (const [index, bot] of params.bots.entries()) {
    const id = `${params.idPrefix ?? 'here'}-${index}`
    const folder = join(home, '.orca', 'bots', `folder-${index}`)
    folders.set(bot.name, folder)
    if (!bot.isLeftover) rows.push({ id, name: bot.name })
    await writeFiles({
      folder,
      files: { 'bot.json': JSON.stringify({ id, name: bot.name, ...bot.record }), ...bot.files }
    })
  }
  const stdout = JSON.stringify({ ok: true, result: { bots: rows } })
  const homeOf = (name: string): string => folders.get(name) ?? ''
  return {
    logs,
    calls,
    homeOf,
    read: ({ name, path }) => readFile(join(homeOf(name), path), 'utf8'),
    context: {
      home,
      platform: 'darwin',
      hostId: 'host',
      run: async (call) => {
        calls.push(call)
        return { code: 0, stdout, stderr: '', ...params.reply }
      },
      store: { get: async () => undefined, set: async () => {} },
      log: (message) => logs.push(message)
    }
  }
}

export async function writeFiles(params: {
  folder: string
  files: Record<string, string | Uint8Array>
}): Promise<void> {
  for (const [path, content] of Object.entries(params.files)) {
    const file = join(params.folder, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
  }
}

export function textItem(params: { key: string; content: string }): SyncItem {
  return { ...params, label: params.key, encoding: 'utf8' }
}

/** Applies one item as the engine does: `expected` is what the part reads here now, unless given. */
export async function applyItem(params: {
  part: SyncPart
  context: SyncContext
  item: SyncItem
  expected?: ApplyInput['expected']
}): Promise<ApplyOutcome[]> {
  const { part, context, item } = params
  const { key } = item
  const here = (await part.readLocal(context)).items.find((other) => other.key === key) ?? null
  const expected = params.expected === undefined ? here : params.expected
  return part.apply({ context, inputs: [{ key, item, expected }] })
}
