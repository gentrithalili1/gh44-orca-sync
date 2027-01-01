import type { Skip, Todo } from '../../protocol'
import type { SyncPart } from '../part'
import { createId } from './ids'
import { toSafeText } from './summaries'

/** Skips and to-dos of one part, with the item behind each. */
export type PartReport = {
  skips: Skip[]
  todos: Todo[]
  sources: Map<string, { part: SyncPart; key: string }>
  addSkip: (params: { skip: Skip; key: string }) => void
  addTodo: (params: { todo: Todo; key: string }) => void
  addFailure: (params: { key: string; label: string; message: string }) => void
}

export function createPartReport(part: SyncPart): PartReport {
  const skips: Skip[] = []
  const todos: Todo[] = []
  const sources: PartReport['sources'] = new Map()

  function addSkip({ skip, key }: { skip: Skip; key: string }): void {
    skips.push(skip)
    sources.set(skip.id, { part, key })
  }

  return {
    skips,
    todos,
    sources,
    addSkip,
    addTodo: ({ todo, key }) => {
      todos.push(toShownTodo(todo))
      sources.set(todo.id, { part, key })
    },
    addFailure: ({ key, label, message }) => {
      const id = createId(['failed', part.id, key])
      addSkip({ key, skip: { id, part: part.id, label: toSafeText(label), reason: 'failed', message } })
    }
  }
}

/** To-dos can carry text from the repo; the panel only opens https pages. */
function toShownTodo(todo: Todo): Todo {
  const { url, ...rest } = todo
  const isWebPage = url !== undefined && URL.canParse(url) && new URL(url).protocol === 'https:'
  return {
    ...rest,
    label: toSafeText(todo.label),
    help: toSafeText(todo.help),
    ...(isWebPage ? { url } : {})
  }
}
