import { join } from 'node:path'

import type { ApplyInput, ApplyOutcome, LocalRead, SyncContext, SyncItem, SyncPart } from '../../part'
import { isRecord, parseJson, readTextFile, writeFileAtomic } from '../../safety'

const FILE_VERSION = 1
const FILE_MODE = 0o644
const ROOT_KEYS: readonly string[] = ['$schema', 'version', 'keybindings', 'platforms', 'migrations']
const PLATFORM_LABELS = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' } as const
const COMMON = 'common'
const ACTION_ID = /^[A-Za-z][A-Za-z0-9._-]{0,120}$/
const MAX_BINDINGS = 20
const MAX_BINDING_LENGTH = 100
const CHANGED_MESSAGE = 'It changed on this computer meanwhile. Check again.'
const BYTE_ORDER_MARK = /^\uFEFF/

type Platform = keyof typeof PLATFORM_LABELS
type Scope = typeof COMMON | Platform
type Sections = Map<Scope, Record<string, unknown>>
type Document = Record<string, unknown>

type ShortcutsRead =
  | { status: 'ok'; text: string; document: Document; sections: Sections }
  | { status: 'missing' }
  | { status: 'problem'; message: string }

export const shortcutsPart: SyncPart = {
  id: 'shortcuts',
  isOnByDefault: true,
  storage: 'json',
  deletes: 'both',
  readLocal,
  describeRepoItem: ({ key }) => ({ label: getLabel(key) }),
  // Orca reads the file when it starts, not when it changes.
  describeChange: ({ before, after, direction }) =>
    `${formatBindings(before)} → ${formatBindings(after)}${direction === 'down' ? ', after restart' : ''}`,
  isKnownRepoItem: ({ key, content }) => parseKey(key) !== null && readBindings(parseJson(content)) !== null,
  backupPaths: async ({ context }) => [getPath(context)],
  apply,
  localPath: async ({ context }) => getPath(context)
}

function getPath({ home }: SyncContext): string {
  return join(home, '.orca', 'keybindings.json')
}

async function readFile(context: SyncContext): Promise<ShortcutsRead> {
  const file = await readTextFile(getPath(context))
  if (file.status === 'missing') return { status: 'missing' }
  if (file.status === 'brokenLink') {
    return {
      status: 'problem',
      message: 'keybindings.json is a link to a file that does not exist. Fix the link, then check again.'
    }
  }
  const document = parseJson(file.text.replace(BYTE_ORDER_MARK, ''))
  const sections = isRecord(document) ? readSections(document) : null
  return isRecord(document) && sections
    ? { status: 'ok', text: file.text, document, sections }
    : {
        status: 'problem',
        message: 'keybindings.json has a mistake. Fix it in Orca Settings, then check again.'
      }
}

/** Shortcuts for every system, plus the ones for a single system. Null when a section is not an object. */
function readSections(document: Document): Sections | null {
  // The first files had the actions at the top level.
  const common =
    document.keybindings ??
    Object.fromEntries(Object.entries(document).filter(([key]) => !ROOT_KEYS.includes(key)))
  const platforms = document.platforms ?? {}
  if (!isRecord(common) || !isRecord(platforms)) return null
  const sections: Sections = new Map([[COMMON, common]])
  for (const platform of getPlatforms()) {
    const section = platforms[platform] ?? {}
    if (!isRecord(section)) return null
    sections.set(platform, section)
  }
  return sections
}

function getPlatforms(): Platform[] {
  return ['darwin', 'linux', 'win32']
}

async function readLocal(context: SyncContext): Promise<LocalRead> {
  const file = await readFile(context)
  // Without a file nothing was changed or deleted on purpose, so the repo keeps what it has.
  if (file.status === 'missing') return { items: [], groups: [], access: 'downloadOnly' }
  if (file.status === 'problem')
    return { items: [], groups: [], access: 'downloadOnly', problem: file.message }
  const items: SyncItem[] = []
  for (const [scope, section] of file.sections) {
    for (const [action, value] of Object.entries(section)) {
      if (!ACTION_ID.test(action)) continue
      const key = `${scope}:${action}`
      const bindings = readBindings(value)
      if (!bindings) {
        const problem = `keybindings.json has a mistake at "${action}". Fix it, then check again.`
        return { items: [], groups: [], access: 'downloadOnly', problem }
      }
      items.push({ key, label: getLabel(key), content: JSON.stringify(bindings), encoding: 'utf8' })
    }
  }
  return { items, groups: [], access: 'full' }
}

async function apply({
  context,
  inputs
}: {
  context: SyncContext
  inputs: ApplyInput[]
}): Promise<ApplyOutcome[]> {
  const file = await readFile(context)
  if (file.status === 'problem')
    return inputs.map(({ key }) => ({ key, status: 'failed', message: file.message }))
  const document = file.status === 'ok' ? file.document : {}
  const sections: Sections = file.status === 'ok' ? file.sections : new Map()
  const outcomes = inputs.map(({ key, item, expected }): ApplyOutcome => {
    const parsed = parseKey(key)
    const bindings = item ? readBindings(parseJson(item.content)) : []
    if (!parsed || !bindings) return { key, status: 'failed', message: 'Orca does not know this shortcut.' }
    const actions = sections.get(parsed.scope) ?? {}
    if (!isAsExpected({ actions, action: parsed.action, expected }))
      return { key, status: 'failed', message: CHANGED_MESSAGE }
    const section = Object.entries(actions).filter(([action]) => action !== parsed.action)
    sections.set(parsed.scope, Object.fromEntries(item ? [...section, [parsed.action, bindings]] : section))
    return { key, status: 'applied' }
  })
  if (!outcomes.some(({ status }) => status === 'applied')) return outcomes
  const isWritten = await writeFileAtomic({
    path: getPath(context),
    data: `${JSON.stringify(createDocument({ document, sections }), null, 2)}\n`,
    mode: FILE_MODE,
    expected: file.status === 'ok' ? file.text : null
  })
  return isWritten ? outcomes : inputs.map(({ key }) => ({ key, status: 'failed', message: CHANGED_MESSAGE }))
}

function isAsExpected({
  actions,
  action,
  expected
}: {
  actions: Record<string, unknown>
  action: string
  expected: ApplyInput['expected']
}): boolean {
  if (!Object.hasOwn(actions, action)) return expected === null
  const shown = expected && readBindings(parseJson(expected.content))
  return shown !== null && JSON.stringify(readBindings(actions[action])) === JSON.stringify(shown)
}

/** The shape Orca itself writes, keeping root fields and platforms it added. */
function createDocument({ document, sections }: { document: Document; sections: Sections }): Document {
  const root = Object.entries(document).filter(([key]) => ROOT_KEYS.includes(key))
  const platforms = isRecord(document.platforms) ? document.platforms : {}
  return {
    ...Object.fromEntries(root),
    version: FILE_VERSION,
    keybindings: sections.get(COMMON) ?? {},
    platforms: {
      ...platforms,
      ...Object.fromEntries(getPlatforms().map((platform) => [platform, sections.get(platform) ?? {}]))
    }
  }
}

function parseKey(key: string): { scope: Scope; action: string } | null {
  const [name, action, ...rest] = key.split(':')
  const scope = [COMMON, ...getPlatforms()].find((known): known is Scope => known === name)
  return scope && action && rest.length === 0 && ACTION_ID.test(action) ? { scope, action } : null
}

/** Orca takes a text, a list, or null and false for "no shortcut". Null here: it takes none of it. */
function readBindings(value: unknown): string[] | null {
  if (value === null || value === false) return []
  const list: unknown[] = Array.isArray(value) ? value : [value]
  if (list.length > MAX_BINDINGS) return null
  const bindings = list.filter((entry) => typeof entry === 'string' && entry.length <= MAX_BINDING_LENGTH)
  return bindings.length === list.length ? bindings.map(String) : null
}

function getLabel(key: string): string {
  const parsed = parseKey(key)
  if (!parsed) return key
  const words = parsed.action
    .replaceAll(/([a-z\d])([A-Z])/g, '$1 $2')
    .replaceAll(/[._-]+/g, ' ')
    .toLowerCase()
  const label = words.charAt(0).toUpperCase() + words.slice(1)
  return parsed.scope === COMMON ? label : `${label} (${PLATFORM_LABELS[parsed.scope]})`
}

function formatBindings(content: string | null): string {
  if (content === null) return 'default'
  return readBindings(parseJson(content))?.join(', ') || 'none'
}
