import type { PartId } from '../../protocol'
import { hashText } from '../repo'

const ID_LENGTH = 24

export function createId(values: (string | null)[]): string {
  return hashText(JSON.stringify(values)).slice(0, ID_LENGTH)
}

/** Names an item in the saved state. */
export function getItemPath({ part, key }: { part: { id: PartId }; key: string }): string {
  return `${part.id}/${key}`
}
