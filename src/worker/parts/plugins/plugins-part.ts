import { isDeepStrictEqual } from 'node:util'

import type { Todo } from '../../../protocol'
import type { ApplyOutcome, LocalGroup, LocalRead, SyncContext, SyncPart } from '../../part'
import { createReinstallTodo, installPlugin } from './install-plugin'
import { readPlugins, readTerminalThemePlugins } from './read-plugins'
import { describePluginOrigin } from './utils/describe-plugin-origin'
import { parsePlugin, serializePlugin } from './utils/plugin-value'

const LOCAL_NOTE = "Local folder, can't be reinstalled elsewhere"
const THEME_WARNING = 'The terminal theme needs this plugin. Add its folder on your other computers too.'
const UNREADABLE = 'Plugins cannot be read. Open Orca, then check again.'

export const pluginsPart: SyncPart = {
  id: 'plugins',
  isOnByDefault: true,
  storage: 'json',
  deletes: 'uploadOnly',
  readLocal,
  describeRepoItem,
  isKnownRepoItem: (params) => parsePlugin(params) !== null,
  describeChange: ({ key, direction, before, after }) => {
    if (after === null) return 'remove from list'
    if (direction === 'up') return before === null ? 'add to list' : 'update list'
    const plugin = parsePlugin({ key, content: after })
    const origin = plugin && describePluginOrigin(plugin.source)
    if (plugin?.hasCode) return origin ? `needs approval, from ${origin}` : 'needs approval'
    return origin ? `install from ${origin}` : 'install'
  },
  isSame,
  merge,
  findBlocked: async ({ items }) => {
    const blocked = new Map<string, Todo>()
    for (const { key, content } of items) {
      const plugin = parsePlugin({ key, content })
      if (plugin?.source.kind !== 'local') continue
      blocked.set(key, createReinstallTodo({ key, name: plugin.name }))
    }
    return blocked
  },
  // Installing adds files that Orca owns and replaces none of the person's.
  backupPaths: async () => [],
  apply: async ({ context, inputs }) => {
    const outcomes: ApplyOutcome[] = []
    // One at a time: Orca writes one install record.
    for (const input of inputs) outcomes.push(await installPlugin({ context, input }))
    return outcomes
  }
}

async function readLocal(context: SyncContext): Promise<LocalRead> {
  const plugins = await readPlugins(context)
  if (!plugins) {
    return { items: [], groups: [], access: 'downloadOnly', problem: UNREADABLE }
  }
  const themes = await readTerminalThemePlugins(context.home)
  return {
    access: 'full',
    items: plugins.map(({ key, ...value }) => ({
      key,
      label: value.name,
      group: key,
      content: serializePlugin(value),
      encoding: 'utf8'
    })),
    groups: plugins.map(({ key, name, source }): LocalGroup => {
      if (source.kind !== 'local') return { id: key, label: name }
      const group = { id: key, label: name, note: LOCAL_NOTE }
      return themes.has(key) ? { ...group, warning: THEME_WARNING } : group
    })
  }
}

function describeRepoItem(params: { key: string; content: string }): {
  label: string
  group: LocalGroup
} {
  const plugin = parsePlugin(params)
  const label = plugin?.name ?? params.key
  const group = { id: params.key, label }
  return { label, group: plugin?.source.kind === 'local' ? { ...group, note: LOCAL_NOTE } : group }
}

/** Name and access can differ between two versions, so only the source counts. */
function isSame(params: { key: string; here: string; repo: string }): boolean {
  const here = parsePlugin({ key: params.key, content: params.here })
  const repo = parsePlugin({ key: params.key, content: params.repo })
  if (!here || !repo) return false
  // Someone who runs the plugin from a folder keeps that folder.
  return here.source.kind === 'local' || isDeepStrictEqual(here.source, repo.source)
}

/** Replaces a folder from another computer, which nobody can install from, with the source from here. */
function merge(params: { key: string; here: string; repo: string }): string | null {
  const repo = parsePlugin({ key: params.key, content: params.repo })
  return repo?.source.kind === 'local' ? params.here : null
}
