import type { Skip } from '../../protocol'
import type { SyncContext, SyncItem, SyncPart } from '../part'
import { toBytes } from '../repo'
import { findSecret, findSecretInBytes, isInside, readTextFile } from '../safety'
import { createId } from './ids'
import { toSafeText } from './summaries'

/** Reports the file and line of a secret; the secret itself stays in the scanner. */
export async function findSecretSkip({
  context,
  part,
  item
}: {
  context: SyncContext
  part: SyncPart
  item: SyncItem
}): Promise<Skip | null> {
  const find = (source?: string): ReturnType<typeof findSecret> => {
    if (item.encoding === 'base64') return findSecretInBytes(toBytes(item))
    const content = part.storage === 'json' ? `${JSON.stringify(item.key)}: ${item.content}` : item.content
    return findSecret({ content, ...(source === undefined ? {} : { source }) })
  }
  const isInName = findSecret({ content: item.key }) !== null
  if (!isInName && find() === null) return null

  const path = (await part.localPath?.({ context, key: item.key })) ?? null
  const line = find(path === null ? undefined : await readSource(path))?.line ?? 1
  const shownPath = path === null ? `${part.id}/${item.key}` : toShownPath({ path, home: context.home })
  return {
    id: createId(['secret', part.id, item.key, String(line)]),
    part: part.id,
    label: toSafeText(item.label),
    reason: 'secret',
    file: toSafeText(shownPath),
    line
  }
}

async function readSource(path: string): Promise<string | undefined> {
  try {
    const file = await readTextFile(path)
    return file.status === 'ok' ? file.text : undefined
  } catch {
    // Without the file the line is the one inside the value.
    return undefined
  }
}

function toShownPath({ path, home }: { path: string; home: string }): string {
  return isInside({ root: home, path }) ? `~${path.slice(home.length)}` : path
}
