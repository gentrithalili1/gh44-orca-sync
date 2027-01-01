import type { ChangeView } from '../../protocol'
import type { SyncPart } from '../part'
import { readBytes, toBytes, type Value } from '../repo'
import { hasSecret, parseJson } from '../safety'
import type { PlannedChange } from './change'
import { findChangedLines, type ChangedLine } from './line-diff'
import { HIDDEN_TEXT, showInvisible } from './summaries'

const MAX_LINES = 400
/** Longer lines go on in the next one. With MAX_LINES it keeps an answer below Orca's limit of 1 MiB. */
const MAX_LINE_LENGTH = 300

export function createChangeViews(planned: PlannedChange): ChangeView[] {
  const { key, part, item, here, repo, shouldWriteHere, shouldWriteRepo } = planned
  const shared = { key, storage: part.storage, after: item }
  return [
    ...(shouldWriteHere ? [createView({ ...shared, target: 'here', before: here })] : []),
    ...(shouldWriteRepo ? [createView({ ...shared, target: 'repo', before: repo })] : [])
  ]
}

type ViewParams = {
  target: ChangeView['target']
  key: string
  storage: SyncPart['storage']
  before: Value | null
  after: Value | null
}

export function createView({ target, key, storage, before, after }: ViewParams): ChangeView {
  const sides = { before: normalize({ value: before, storage }), after: normalize({ value: after, storage }) }
  const note = getNote({ ...sides, key, storage })
  if (note !== null) return { target, lines: [], hiddenCount: 0, note }
  const changed = findChangedLines({
    before: toLines({ value: sides.before, storage }),
    after: toLines({ value: sides.after, storage })
  })
  if (changed.length === 0) return { target, lines: [], hiddenCount: 0, note: 'Only line breaks differ' }
  const lines = changed.flatMap(splitLine)
  return { target, lines: lines.slice(0, MAX_LINES), hiddenCount: Math.max(0, lines.length - MAX_LINES) }
}

/** A part may hand over text as base64, so what the bytes are decides. */
function normalize({ value, storage }: Pick<ViewParams, 'storage'> & { value: Value | null }): Value | null {
  return value && storage === 'files' ? readBytes(toBytes(value)) : value
}

function getNote({ key, storage, before, after }: Omit<ViewParams, 'target'>): string | null {
  const isBinary = before?.encoding === 'base64' || after?.encoding === 'base64'
  if (isBinary) {
    if (!before) return `New file, ${formatSize(after)}`
    return after
      ? `File, ${formatSize(before)} → ${formatSize(after)}`
      : `Removed file, ${formatSize(before)}`
  }
  const isHidden = [before, after].some(
    (value) =>
      value && hasSecret(storage === 'json' ? `${JSON.stringify(key)}: ${value.content}` : value.content)
  )
  return isHidden ? HIDDEN_TEXT : null
}

function formatSize(value: Value | null): string {
  return `${Math.ceil((value ? toBytes(value).length : 0) / 1024)} KB`
}

function toLines({ value, storage }: Pick<ViewParams, 'storage'> & { value: Value | null }): string[] {
  if (value === null || value.content === '') return []
  const text = storage === 'json' ? JSON.stringify(parseJson(value.content), null, 2) : value.content
  return text.replace(/\n$/, '').split('\n')
}

function splitLine({ kind, text }: ChangedLine): ChangedLine[] {
  const shown = showInvisible(text)
  const count = Math.max(1, Math.ceil(shown.length / MAX_LINE_LENGTH))
  return Array.from({ length: count }, (_, index) => ({
    kind,
    text: shown.slice(index * MAX_LINE_LENGTH, (index + 1) * MAX_LINE_LENGTH)
  }))
}
