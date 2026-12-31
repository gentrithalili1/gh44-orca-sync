import type { Hit } from './secret-hit'
import { isLikelySecret, isLongRandom, isPlaceholder, isRandom } from './secret-value'

/** Longer values are cut here; the first part is enough to judge them. */
const MAX_VALUE_LENGTH = 512
const MAX_NAME_LENGTH = 40

const BEARER = /\bbearer[ \t]{1,4}([A-Za-z0-9._~+/-]{16,512})/gi
const BASIC = /\bbasic[ \t]{1,4}([A-Za-z0-9+/]{8,512}={0,2})/gi
const USER_AND_PASSWORD = /^[\x20-\x7E]+:[\x20-\x7E]+$/
const URL_PASSWORD = /:\/\/[^\s/:@"'<>]{0,200}:([^\s/@"'<>]{3,200})@/g

const NAME_WORDS = '(?:key|token|secret|password|passwd|passphrase|pass|pwd|credentials?|signature|sig|auth)'
/** `api_key: `, `SECRET=`, `"authToken": `, `\"token\": `, `**Password:** `: a name's last word and what follows. */
const ASSIGNMENT = new RegExp(
  String.raw`(${NAME_WORDS})\\{0,3}["'\x60]?\]?\??\*{0,2}[ \t]{0,8}(?::=|=>|[:=])[ \t]{0,8}(?:\*\*[ \t]{1,4})?`,
  'gi'
)
/** The name is all there is on the line, like a heading. */
const NAME_ALONE = new RegExp(
  String.raw`${NAME_WORDS}["'\x60*]{0,3}[ \t]{0,8}\r?\n(?:[ \t]{0,8}\r?\n)?[ \t]{0,40}["'\x60]?([^\s"'\x60]{20,512})["'\x60]?[ \t\r]{0,8}(?=\n|$)`,
  'gi'
)
/** Also with the `|` or `>` of YAML before the line break. */
const LINE_BREAK = /(?:[|>][+-]?)?[ \t]{0,8}\r?\n[ \t]{0,40}/y
const OPENING_QUOTE = /\\{0,3}(["'`])/y
const BARE_VALUE = /[^\s"'`,;)}\]]{8,512}/y
const REST_OF_LINE = /[ \t]{0,8}[,;]?[ \t\r]{0,8}(?=\n|$)/y

const STRONG_KEY = /(?:api|access|private|secret|auth|encryption|signing|master)[ _-]?key$/i
const PUBLIC_KEY = /public[ _-]?key$/i
const ENV_NAME = /(?:^|[^A-Za-z0-9_])[A-Z][A-Z0-9_]*$/

/** Values that are a secret because of what stands before them. */
export function findInContext(content: string): Hit | null {
  const finders = [findBearer, findBasic, findUrlPassword, findAssigned, findBelowName]
  const hits = finders.flatMap((find) => find(content) ?? [])
  return hits.toSorted((a, b) => a.index - b.index)[0] ?? null
}

function findBearer(content: string): Hit | null {
  return findMatch({
    content,
    pattern: BEARER,
    isSecret: (value) => isLikelySecret({ value, isQuoted: false, isEnv: false })
  })
}

function findBasic(content: string): Hit | null {
  return findMatch({
    content,
    pattern: BASIC,
    isSecret: (value) => USER_AND_PASSWORD.test(Buffer.from(value, 'base64').toString('latin1'))
  })
}

function findUrlPassword(content: string): Hit | null {
  return findMatch({ content, pattern: URL_PASSWORD, isSecret: (value) => !isPlaceholder(value) })
}

function findBelowName(content: string): Hit | null {
  return findMatch({ content, pattern: NAME_ALONE, isSecret: isLongRandom })
}

function findMatch({
  content,
  pattern,
  isSecret
}: {
  content: string
  pattern: RegExp
  isSecret: (value: string) => boolean
}): Hit | null {
  for (const match of content.matchAll(pattern)) {
    const value = match[1]
    if (value && isSecret(value)) return { index: match.index + match[0].lastIndexOf(value), value }
  }
  return null
}

function findAssigned(content: string): Hit | null {
  for (const match of content.matchAll(ASSIGNMENT)) {
    const word = match[1] ?? ''
    const kind = getNameKind({ content, index: match.index, word })
    if (kind === 'none') continue
    const found = readValue({ content, start: match.index + match[0].length })
    if (!found) continue
    const isQuery = isInQuery({ content, index: match.index })
    const value = isQuery ? (found.value.split(/[&#]/)[0] ?? '') : found.value
    const { isQuoted, index } = found
    const isEnv = ENV_NAME.test(getName({ content, index: match.index, word })) && match[0].endsWith('=')
    const isSecret =
      kind === 'strong'
        ? isLikelySecret({ value, isQuoted, isEnv })
        : isRandom({ value, canBeHex: isEnv || isQuery })
    if (isSecret) return { index, value }
  }
  return null
}

type NameParams = { content: string; index: number; word: string }

/** `strong` names hold a secret, `weak` ones only when the value looks like one. */
function getNameKind(params: NameParams): 'strong' | 'weak' | 'none' {
  const { content, index, word } = params
  const lower = word.toLowerCase()
  switch (lower) {
    case 'key': {
      const name = getName(params)
      if (PUBLIC_KEY.test(name)) return 'none'
      return STRONG_KEY.test(name) ? 'strong' : 'weak'
    }
    case 'sig':
    case 'signature':
    case 'auth':
      return isWordStart({ content, index }) ? 'weak' : 'none'
    case 'pass':
    case 'pwd':
      // Not the end of "bypass" or "compass".
      return isWordStart({ content, index }) ? 'strong' : 'none'
    default:
      return 'strong'
  }
}

function getName({ content, index, word }: NameParams): string {
  return content.slice(Math.max(0, index - MAX_NAME_LENGTH), index) + word
}

function isWordStart({ content, index }: Pick<NameParams, 'content' | 'index'>): boolean {
  const before = content.charAt(index - 1)
  return !/[A-Za-z]/.test(before) || (/[a-z]/.test(before) && /[A-Z]/.test(content.charAt(index)))
}

function isInQuery({ content, index }: Pick<NameParams, 'content' | 'index'>): boolean {
  return /[?&][\w.-]*$/.test(content.slice(Math.max(0, index - MAX_NAME_LENGTH), index))
}

type FoundValue = Hit & { isQuoted: boolean }

function readValue({ content, start }: { content: string; start: number }): FoundValue | null {
  const lineBreak = matchAt({ content, pattern: LINE_BREAK, index: start })
  const index = start + (lineBreak?.length ?? 0)
  const opening = matchAt({ content, pattern: OPENING_QUOTE, index })
  if (opening) {
    const text = content.slice(index + opening.length, index + opening.length + MAX_VALUE_LENGTH)
    const line = text.split('\n', 1)[0] ?? ''
    const end = line.indexOf(opening.slice(-1))
    const value = (end === -1 ? line : line.slice(0, end)).replace(/\\{1,3}$/, '')
    return { index: index + opening.length, value, isQuoted: true }
  }
  const value = matchAt({ content, pattern: BARE_VALUE, index })
  if (value === null) return null
  // On a line of its own it is a value; with more words it is a sentence or the next setting.
  const isAlone = matchAt({ content, pattern: REST_OF_LINE, index: index + value.length }) !== null
  return lineBreak !== null && !isAlone ? null : { index, value, isQuoted: false }
}

function matchAt({
  content,
  pattern,
  index
}: {
  content: string
  pattern: RegExp
  index: number
}): string | null {
  pattern.lastIndex = index
  return pattern.exec(content)?.[0] ?? null
}
