import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'

import type { SyncItem, SyncPart } from '../part'
import { parseJson, toCanonicalJson } from '../safety'

export type Value = Pick<SyncItem, 'content' | 'encoding'>

export function toBytes({ content, encoding }: Value): Buffer {
  return Buffer.from(content, encoding)
}

export function readBytes(bytes: Buffer): Value {
  const isText = isUtf8(bytes) && !bytes.includes(0)
  return isText
    ? { content: bytes.toString('utf8'), encoding: 'utf8' }
    : { content: bytes.toString('base64'), encoding: 'base64' }
}

/** Text both sides can be compared in: a part may read a file in the other encoding. */
export function withEncoding({ value, encoding }: { value: Value; encoding: Value['encoding'] }): Value {
  return value.encoding === encoding ? value : { content: toBytes(value).toString(encoding), encoding }
}

export function hashValue({ value, storage }: { value: Value; storage: SyncPart['storage'] }): string {
  return hashText(storage === 'json' ? toCanonicalJson(parseJson(value.content)) : toBytes(value))
}

export function hashText(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex')
}
