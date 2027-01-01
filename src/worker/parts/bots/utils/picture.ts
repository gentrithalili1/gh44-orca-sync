const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HEADER_LENGTH = 24
const TYPE_AT = 12
const WIDTH_AT = 16
const HEIGHT_AT = 20
const MIN_SIDE = 512
const MAX_SIDE = 2000

export const MAX_PICTURE_BYTES = 2 * 1024 * 1024

/** What Orca takes as a bot's picture: a square PNG of 512 to 2000 px and at most 2 MB. */
export function isBotPicture(bytes: Buffer): boolean {
  if (bytes.length < HEADER_LENGTH || bytes.length > MAX_PICTURE_BYTES) return false
  if (!bytes.subarray(0, PNG_START.length).equals(PNG_START)) return false
  if (bytes.toString('latin1', TYPE_AT, WIDTH_AT) !== 'IHDR') return false
  const width = bytes.readUInt32BE(WIDTH_AT)
  return width === bytes.readUInt32BE(HEIGHT_AT) && width >= MIN_SIDE && width <= MAX_SIDE
}
