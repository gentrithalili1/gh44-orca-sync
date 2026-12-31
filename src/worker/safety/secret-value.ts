const MIN_ENTROPY = 3
const MIN_BARE_ENTROPY = 2.5
const MIN_QUOTED_LENGTH = 8
const MIN_BARE_LENGTH = 12
const MIN_ENV_LENGTH = 8
const MIN_LETTERS_ONLY_LENGTH = 16
const MIN_RANDOM_LENGTH = 12
const MIN_LONG_RANDOM_LENGTH = 20
const MIN_RANDOM_SWITCHES = 3
const MIN_LONG_RANDOM_SWITCHES = 5

const PLAIN_WORDS = /^(?:[A-Z]?[a-z]+(?:[-_. /:][A-Z]?[a-z]+)*|[A-Z_]+)$/
/** `$NAME`, `${NAME}`, `$(command)`, `<token>`, `{{token}}`, `%TOKEN%`, `***`, `process.env.TOKEN`, `xxxx`. */
const PLACEHOLDER =
  /^(?:\$[A-Z_][A-Z0-9_]*$|\$[{(]|\$env:\w+$|\*+$|<|\{|\[|%\w+%$|process\.|import\.|env\.|os\.|op:\/\/|https?:\/\/[^@]*$|x+$|\.+$|your[-_ ]|example|changeme|redacted|(?:password|passwd|pass|secret|token)$)/i
/** The case of `$NAME` matters: `$ecretPassw0rd` is a password. */
const MIXED_CASE_VARIABLE = /^\$(?=[A-Z_]*[a-z])[A-Za-z_][A-Za-z0-9_]*$/
/** A call, an index, a chain of names, or words with a number at the end. */
const CODE =
  /[([]|^[A-Za-z_$][\w$]{0,30}(?:\??\.[A-Za-z_$][\w$]{0,30})+$|^[A-Za-z]+(?:[-_./:][A-Za-z]+)*[-_./:]?v?\d{0,3}$/
const PATH = /^(?:~|\.{1,2})?\//
/** `Cmd+Shift+F12` */
const KEY_CHORD =
  /^(?:(?:cmd|command|ctrl|control|alt|opt|option|shift|meta|mod|super|win|fn)\+){1,4}[\w./-]{1,12}$/i
/** `2024-10-12T10:00:00Z`, `expires-2025-01-31` */
const DATE = /^(?:[A-Za-z]{1,20}[-_]){0,3}\d{4}-\d{2}-\d{2}(?:T[\d:.]{4,12}(?:Z|[+-]\d{2}:?\d{2})?)?$/
/** `scripts/check-2024.sh` */
const FILE = /^[\w.-]{1,60}(?:\/[\w.-]{1,60}){1,12}\.[A-Za-z]{1,5}$/
const HEX = /^(?:[0-9a-f]+|[0-9a-f-]{36})$/i
const PASSWORD_SYMBOL = /^.+[!@#$%^&*+=?~|]/

export type ValueKind = {
  isQuoted: boolean
  /** `SOME_NAME=value`, where a value is never code. */
  isEnv: boolean
}

export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value) && !MIXED_CASE_VARIABLE.test(value)
}

/** For the value of a name like `token` or `password`. */
export function isLikelySecret({ value, isQuoted, isEnv }: ValueKind & { value: string }): boolean {
  if (/\s/.test(value) || isPlaceholder(value)) return false
  const isOrdinary = [PATH, KEY_CHORD, DATE, FILE].some((pattern) => pattern.test(value))
  if (isOrdinary && !isRandom({ value, canBeHex: true })) return false
  const hasLetters = /[A-Za-z]/.test(value)
  const hasMixedCharacters = hasLetters && /\d/.test(value)
  if (!isQuoted) {
    if (!hasMixedCharacters || (!isEnv && CODE.test(value))) return false
    return value.length >= (isEnv ? MIN_ENV_LENGTH : MIN_BARE_LENGTH) && getEntropy(value) >= MIN_BARE_ENTROPY
  }
  if (value.length < MIN_QUOTED_LENGTH) return false
  if (hasMixedCharacters || (hasLetters && PASSWORD_SYMBOL.test(value))) return true
  // Without digits it takes a longer value that isn't words or a name.
  return (
    value.length >= MIN_LETTERS_ONLY_LENGTH && !PLAIN_WORDS.test(value) && getEntropy(value) >= MIN_ENTROPY
  )
}

/** For names like `key`, which mostly hold ordinary words. Hashes and ids look random too, so hex is told apart. */
export function isRandom({ value, canBeHex }: { value: string; canBeHex: boolean }): boolean {
  if (isPlaceholder(value) || (!canBeHex && HEX.test(value))) return false
  return value
    .split(/[^A-Za-z0-9]/)
    .some((piece) => piece.length >= MIN_RANDOM_LENGTH && countSwitches(piece) >= MIN_RANDOM_SWITCHES)
}

/** For a line that only stands below a name. */
export function isLongRandom(value: string): boolean {
  return (
    value.length >= MIN_LONG_RANDOM_LENGTH &&
    !HEX.test(value) &&
    /^[A-Za-z0-9+/=_.~-]+$/.test(value) &&
    countSwitches(value) >= MIN_LONG_RANDOM_SWITCHES
  )
}

/** How often letters and digits take turns: rarely in words, often in a generated value. */
function countSwitches(value: string): number {
  return value.match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g)?.length ?? 0
}

function getEntropy(value: string): number {
  const counts = new Map<string, number>()
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1)
  return [...counts.values()].reduce((sum, count) => {
    const share = count / value.length
    return sum - share * Math.log2(share)
  }, 0)
}
