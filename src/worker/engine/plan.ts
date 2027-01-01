import type { PartState, Skip, Todo } from '../../protocol'
import type { SyncContext, SyncPart } from '../part'
import type { RepoData, RepoPart, Value } from '../repo'
import type { PlannedChange } from './change'
import type { Bases } from './data-folder'
import { planPart } from './part-plan'
import type { Selection, Waiting } from './saved-state'

export type Plan = {
  parts: PartState[]
  changes: PlannedChange[]
  skips: Skip[]
  todos: Todo[]
  bases: Bases
  waiting: Waiting
  /** The item behind every skip and to-do id. */
  sources: Map<string, { part: SyncPart; key: string }>
}

type PlanParams = {
  context: SyncContext
  parts: SyncPart[]
  data: RepoData
  bases: Bases
  waiting: Waiting
  selection: Selection
}

/** Compares every part. Reads only; the caller saves `bases` and `waiting`. */
export async function createPlan({
  context,
  parts,
  data,
  bases,
  waiting,
  selection
}: PlanParams): Promise<Plan> {
  const partPlans = await Promise.all(
    parts.map((part) =>
      planPart({
        context,
        part,
        repoPart: data.parts.get(part.id) ?? createEmptyRepoPart(),
        bases: new Map(bases.get(part.id)),
        waiting,
        selection
      })
    )
  )
  const todos = new Map(partPlans.flatMap((plan) => plan.todos).map((todo) => [todo.id, todo]))
  return {
    parts: partPlans.map(({ state }) => state),
    changes: partPlans.flatMap(({ changes }) => changes),
    skips: partPlans.flatMap(({ skips }) => skips),
    todos: [...todos.values()],
    bases: new Map(partPlans.map(({ state, bases: partBases }) => [state.id, partBases])),
    waiting: Object.fromEntries(partPlans.flatMap((plan) => [...plan.waiting])),
    sources: new Map(partPlans.flatMap(({ sources }) => [...sources]))
  }
}

function createEmptyRepoPart(): RepoPart {
  return { values: new Map<string, Value>(), refused: [], isBroken: false }
}
