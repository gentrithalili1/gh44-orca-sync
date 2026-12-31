import { isDeepStrictEqual } from 'node:util'

import { editSettingsDocument, getSettingsPath, readSettingsDocument } from '../../orca-settings'
import type { ApplyInput, ApplyOutcome, LocalRead, SyncContext, SyncItem, SyncPart } from '../../part'
import { parseJson, readTextFile, writeFileAtomic } from '../../safety'
import { readSettingsFileState } from '../../settings-file'
import { PORTABLE_SETTING_NAMES } from './portable-names'

const FILE_MODE = 0o644
const EMPTY_DOCUMENT = '{}\n'
const CHANGED_MEANWHILE = 'It changed on this computer meanwhile. Check again.'
const MAX_TEXT_LENGTH = 1_000
const MAX_SHOWN_LENGTH = 40
const ACRONYMS: Record<string, string> = {
  ci: 'CI',
  pr: 'PR',
  tui: 'TUI',
  ms: '(ms)',
  jira: 'Jira',
  orca: 'Orca',
  git: 'Git'
}

type SettingsRead =
  | { status: 'ok'; text: string; values: Map<string, unknown> }
  /** No file, or a blank one, which Orca treats the same. `text` is what it holds. */
  | { status: 'missing'; text: string | null }
  | { status: 'problem'; message: string }

export const settingsPart: SyncPart = {
  id: 'settings',
  isOnByDefault: true,
  storage: 'json',
  deletes: 'both',
  readLocal,
  describeRepoItem: ({ key }) => ({ label: getLabel(key) }),
  describeChange: ({ before, after }) => `${formatValue(before)} → ${formatValue(after)}`,
  isKnownRepoItem: ({ key, content }) =>
    PORTABLE_SETTING_NAMES.has(key) && isSettingValue(parseJson(content)),
  backupPaths: async ({ context }) => [getSettingsPath(context.home)],
  apply,
  localPath: async ({ context }) => getSettingsPath(context.home)
}

async function readFile(context: SyncContext): Promise<SettingsRead> {
  const file = await readTextFile(getSettingsPath(context.home))
  if (file.status === 'brokenLink') {
    return {
      status: 'problem',
      message: 'settings.json is a link to a file that does not exist. Fix the link, then check again.'
    }
  }
  if (file.status === 'missing') return { status: 'missing', text: null }
  if (file.text.trim() === '') return { status: 'missing', text: file.text }
  const document = readSettingsDocument(file.text)
  return document.status === 'ok'
    ? { status: 'ok', text: file.text, values: document.values }
    : {
        status: 'problem',
        message: `settings.json has a mistake on line ${document.line}. Fix it, then check again.`
      }
}

async function readLocal(context: SyncContext): Promise<LocalRead> {
  const [file, state] = await Promise.all([readFile(context), readSettingsFileState(context)])
  if (file.status === 'problem')
    return { items: [], groups: [], access: 'downloadOnly', problem: file.message }
  const values = file.status === 'ok' ? [...file.values] : []
  const items = values
    .filter(([key]) => PORTABLE_SETTING_NAMES.has(key))
    .map(([key, value]): SyncItem => ({
      key,
      label: getLabel(key),
      content: JSON.stringify(value),
      encoding: 'utf8'
    }))
  // While Orca doesn't use the file, a missing or old value there says nothing about the real setting.
  const access = file.status === 'ok' && state.status === 'on' ? 'full' : 'downloadOnly'
  return { items, groups: [], access }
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
  const values = file.status === 'ok' ? file.values : new Map<string, unknown>()
  const edits = new Map<string, unknown>()
  const outcomes = inputs.map(({ key, item, expected }): ApplyOutcome => {
    const value = item ? parseJson(item.content) : undefined
    if (!PORTABLE_SETTING_NAMES.has(key) || (item && !isSettingValue(value))) {
      return { key, status: 'failed', message: 'Orca does not read this setting from the file.' }
    }
    if (!isDeepStrictEqual(values.get(key), expected ? parseJson(expected.content) : undefined)) {
      return { key, status: 'failed', message: CHANGED_MEANWHILE }
    }
    edits.set(key, value)
    return { key, status: 'applied' }
  })
  if (edits.size === 0) return outcomes
  const isWritten = await writeFileAtomic({
    path: getSettingsPath(context.home),
    data: editSettingsDocument({ raw: file.status === 'ok' ? file.text : EMPTY_DOCUMENT, edits }),
    mode: FILE_MODE,
    expected: file.text
  })
  if (isWritten) return outcomes
  return outcomes.map((outcome) =>
    edits.has(outcome.key) ? { key: outcome.key, status: 'failed', message: CHANGED_MEANWHILE } : outcome
  )
}

/** Every setting Orca keeps in the file is a switch, a number or a short text. */
function isSettingValue(value: unknown): boolean {
  switch (typeof value) {
    case 'boolean':
      return true
    case 'number':
      return Number.isFinite(value)
    case 'string':
      return value.length <= MAX_TEXT_LENGTH
    default:
      return false
  }
}

/** "terminal.fontSize" reads "Terminal font size". */
function getLabel(key: string): string {
  const words = key
    .replaceAll(/([a-z\d])([A-Z])/g, '$1 $2')
    .split(/[ .]/)
    .map((word) => ACRONYMS[word.toLowerCase()] ?? word.toLowerCase())
  const label = words.join(' ')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function formatValue(content: string | null): string {
  if (content === null) return 'default'
  const value = parseJson(content)
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  const text = typeof value === 'string' ? value || 'empty' : content
  return text.length > MAX_SHOWN_LENGTH ? `${text.slice(0, MAX_SHOWN_LENGTH - 1)}…` : text
}
