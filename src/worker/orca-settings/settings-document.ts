import { parseJson } from '../safety'

/** One `"key": value` of the top level, with where its text starts and ends. */
type Property = { key: string; start: number; valueStart: number; end: number; value: unknown }
type Document = { properties: Property[]; open: number; close: number }

export type SettingsDocument =
  | { status: 'ok'; values: Map<string, unknown> }
  /** `line` is 1-based. */
  | { status: 'invalid'; line: number }

/** `undefined` removes the key. */
export type Edits = ReadonlyMap<string, unknown>

const BYTE_ORDER_MARK = '\uFEFF'
const MAX_DEPTH = 100

class JsoncError extends Error {
  readonly offset: number

  constructor(offset: number) {
    super('Not valid')
    this.offset = offset
  }
}

/** JSON with comments and trailing commas, as Orca reads settings.json. */
export function readSettingsDocument(raw: string): SettingsDocument {
  const text = withoutMark(raw)
  try {
    const { properties } = parseDocument(text)
    return { status: 'ok', values: new Map(properties.map(({ key, value }) => [key, value])) }
  } catch (error) {
    if (!(error instanceof JsoncError)) throw error
    return { status: 'invalid', line: text.slice(0, error.offset).split('\n').length }
  }
}

/** Changes only the given keys; comments, order, indentation and line endings stay. */
export function editSettingsDocument({ raw, edits }: { raw: string; edits: Edits }): string {
  const mark = raw.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : ''
  let text = withoutMark(raw)
  for (const [key, value] of edits) {
    text = value === undefined ? removeKey({ text, key }) : setKey({ text, key, value })
  }
  return mark + text
}

/** Changes only the key's name. Null when `from` is missing, `to` is taken or the text has a mistake. */
export function renameSettingsKey({
  raw,
  from,
  to
}: {
  raw: string
  from: string
  to: string
}): string | null {
  const document = readSettingsDocument(raw)
  if (document.status === 'invalid' || document.values.has(to)) return null
  const mark = raw.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : ''
  const text = withoutMark(raw)
  const property = parseDocument(text).properties.find(({ key }) => key === from)
  if (!property) return null
  const nameEnd = readString({ text, offset: property.start }).end
  return mark + text.slice(0, property.start) + JSON.stringify(to) + text.slice(nameEnd)
}

function withoutMark(raw: string): string {
  return raw.startsWith(BYTE_ORDER_MARK) ? raw.slice(BYTE_ORDER_MARK.length) : raw
}

function setKey({ text, key, value }: { text: string; key: string; value: unknown }): string {
  const { properties, open, close } = parseDocument(text)
  const existing = properties.find((property) => property.key === key)
  if (existing) return text.slice(0, existing.valueStart) + JSON.stringify(value) + text.slice(existing.end)

  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const indent = /^([ \t]+)["/]/m.exec(text)?.[1] ?? '  '
  const last = properties.at(-1)
  const comma = last ? skipSpace({ text, offset: last.end }) : open
  const hasTrailingComma = last !== undefined && text[comma] === ','
  const body =
    last && !hasTrailingComma
      ? `${text.slice(0, last.end)},${text.slice(last.end, close)}`
      : text.slice(0, close)
  const line = `${indent}${JSON.stringify(key)}: ${JSON.stringify(value)}${hasTrailingComma ? ',' : ''}`
  return `${body.trimEnd()}${eol}${line}${eol}${text.slice(close)}`
}

/** Removes the entry and its comma, and the line when nothing else is on it. Comments stay. */
function removeKey({ text, key }: { text: string; key: string }): string {
  const { properties } = parseDocument(text)
  const index = properties.findIndex((property) => property.key === key)
  const property = properties[index]
  if (!property) return text
  const previous = properties[index - 1]
  const next = skipSpace({ text, offset: property.end })

  let { start, end } = property
  let before = text.slice(0, start)
  let after = text.slice(end)
  if (text[next] === ',') {
    const between = text.slice(end, next)
    after = between.trim() === '' ? text.slice(next + 1) : between + text.slice(next + 1)
  } else if (previous) {
    const comma = skipSpace({ text, offset: previous.end })
    before = text.slice(0, comma) + text.slice(comma + 1, start)
  }
  const lineStart = /(?:^|\n)([ \t]*)$/.exec(before)
  const lineEnd = /^[ \t]*\r?\n/.exec(after)
  if (lineStart && lineEnd) {
    start = before.length - (lineStart[1]?.length ?? 0)
    end = lineEnd[0].length
    return before.slice(0, start) + after.slice(end)
  }
  return before + after
}

function parseDocument(text: string): Document {
  const open = skipSpace({ text, offset: 0 })
  if (text[open] !== '{') throw new JsoncError(open)
  const properties: Property[] = []
  const close = readMembers({
    text,
    open,
    depth: 0,
    onProperty: (property) => {
      // Orca reads the last copy and edits the first, so a repeated key can't be written safely.
      if (properties.some(({ key }) => key === property.key)) throw new JsoncError(property.start)
      properties.push(property)
    }
  })
  const rest = skipSpace({ text, offset: close + 1 })
  if (rest < text.length) throw new JsoncError(rest)
  return { properties, open, close }
}

/** Returns the offset of the closing brace. */
function readMembers({
  text,
  open,
  depth,
  onProperty
}: {
  text: string
  open: number
  depth: number
  onProperty: (property: Property) => void
}): number {
  let offset = skipSpace({ text, offset: open + 1 })
  while (text[offset] !== '}') {
    const start = offset
    const name = readString({ text, offset })
    const colon = skipSpace({ text, offset: name.end })
    if (text[colon] !== ':') throw new JsoncError(colon)
    const valueStart = skipSpace({ text, offset: colon + 1 })
    const { value, end } = readValue({ text, offset: valueStart, depth: depth + 1 })
    onProperty({ key: name.value, start, valueStart, end, value })
    offset = readSeparator({ text, offset: end, close: '}' })
  }
  return offset
}

function readSeparator({ text, offset, close }: { text: string; offset: number; close: string }): number {
  const next = skipSpace({ text, offset })
  if (text[next] === ',') return skipSpace({ text, offset: next + 1 })
  if (text[next] === close) return next
  throw new JsoncError(next)
}

type ReadResult<T> = { value: T; end: number }

function readValue({
  text,
  offset,
  depth
}: {
  text: string
  offset: number
  depth: number
}): ReadResult<unknown> {
  if (depth > MAX_DEPTH) throw new JsoncError(offset)
  const first = text[offset]
  if (first === '"') return readString({ text, offset })
  if (first === '{') {
    const entries: [string, unknown][] = []
    const close = readMembers({
      text,
      open: offset,
      depth,
      onProperty: ({ key, value }) => entries.push([key, value])
    })
    return { value: Object.fromEntries(entries), end: close + 1 }
  }
  if (first === '[') {
    const values: unknown[] = []
    let next = skipSpace({ text, offset: offset + 1 })
    while (text[next] !== ']') {
      const { value, end } = readValue({ text, offset: next, depth: depth + 1 })
      values.push(value)
      next = readSeparator({ text, offset: end, close: ']' })
    }
    return { value: values, end: next + 1 }
  }
  const word = /^[-+.\w]+/.exec(text.slice(offset, offset + MAX_DEPTH))?.[0] ?? ''
  const value = parseJson(word)
  if (value === undefined) throw new JsoncError(offset)
  return { value, end: offset + word.length }
}

function readString({ text, offset }: { text: string; offset: number }): ReadResult<string> {
  if (text[offset] !== '"') throw new JsoncError(offset)
  let end = offset + 1
  while (end < text.length && text[end] !== '"' && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1
  const value = text[end] === '"' ? parseJson(text.slice(offset, end + 1)) : undefined
  if (typeof value !== 'string') throw new JsoncError(offset)
  return { value, end: end + 1 }
}

/** The next offset that is neither white space nor a comment. */
function skipSpace({ text, offset }: { text: string; offset: number }): number {
  let next = offset
  for (;;) {
    while (next < text.length && ' \t\r\n'.includes(text.charAt(next))) next += 1
    if (text.startsWith('//', next)) {
      const end = text.indexOf('\n', next)
      next = end === -1 ? text.length : end
    } else if (text.startsWith('/*', next)) {
      const end = text.indexOf('*/', next + 2)
      if (end === -1) throw new JsoncError(next)
      next = end + 2
    } else {
      return next
    }
  }
}
