import type { SyncItem } from '../../../part'
import { readBytes, toBytes } from '../../../repo'

export const MAX_FILE_BYTES = 1024 * 1024

export const isText = (bytes: Buffer): boolean => readBytes(bytes).encoding === 'utf8'

/** Whether a repo item can become a text file here. */
export function isTextItem(item: SyncItem): boolean {
  const bytes = toBytes(item)
  return bytes.length <= MAX_FILE_BYTES && isText(bytes)
}
