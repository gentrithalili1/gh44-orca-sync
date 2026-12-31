import type { Todo } from '../../../protocol'
import type { ApplyInput, ApplyOutcome, RunResult, SyncContext } from '../../part'
import { isRecord, parseJson } from '../../safety'
import type { PluginSource } from './utils/plugin-source'
import { parsePlugin, type PluginValue } from './utils/plugin-value'

const INSTALL_TIMEOUT_MS = 10 * 60_000
const APPROVAL_EXIT_CODE = 3
const MAX_MESSAGE_LENGTH = 200
const MAX_CATALOG_LINK_LENGTH = 512

type InstallSource = Exclude<PluginSource, { kind: 'local' }>
type Reply = { errorCode: string | null; message: string; pluginKey: string | null }

/** Never passes an approval: what a plugin may do is for the person to accept. */
export async function installPlugin(params: {
  context: SyncContext
  input: ApplyInput
}): Promise<ApplyOutcome> {
  const { context, input } = params
  const { key, item } = input
  const fail = (message: string): ApplyOutcome => ({ key, status: 'failed', message })
  if (!item) return fail('Orca Sync never uninstalls a plugin.')
  const plugin = parsePlugin({ key, content: item.content })
  if (!plugin) return fail('The repo has an entry for this plugin that is not valid.')
  const { source } = plugin
  if (source.kind === 'local') {
    return { key, status: 'needsYou', todo: createReinstallTodo({ key, name: plugin.name }) }
  }
  const result = await context.run({
    program: 'orca',
    args: getInstallArgs(source),
    // Orca takes a folder of that name in the current folder over the catalog.
    cwd: context.home,
    timeoutMs: INSTALL_TIMEOUT_MS
  })
  const reply = readReply(result)
  if (reply.pluginKey && reply.pluginKey !== key) {
    return fail(`Its source now holds a different plugin, ${reply.pluginKey}.`)
  }
  if (reply.errorCode === 'approval_required' || result.code === APPROVAL_EXIT_CODE) {
    return { key, status: 'needsYou', todo: createApproveTodo({ key, plugin, source }) }
  }
  if (result.code !== 0 || !reply.pluginKey) return fail(getFailure({ reply, source }))
  return { key, status: 'applied' }
}

function getInstallArgs(source: InstallSource): string[] {
  switch (source.kind) {
    case 'catalog':
      return ['plugin', 'install', source.id, '--catalog', source.catalog, '--json']
    case 'git':
      return ['plugin', 'install', source.url, ...(source.ref ? ['--ref', source.ref] : []), '--json']
    default: {
      const other: never = source
      throw new Error(`Unknown source ${JSON.stringify(other)}`)
    }
  }
}

function readReply({ stdout }: RunResult): Reply {
  const reply = parseJson(stdout)
  const body = isRecord(reply) ? reply : {}
  const error = isRecord(body.error) ? body.error : {}
  const detail = isRecord(body.result) ? body.result : error.data
  const pluginKey = isRecord(detail) ? detail.pluginKey : null
  return {
    errorCode: typeof error.code === 'string' ? error.code : null,
    message: typeof error.message === 'string' ? error.message : '',
    pluginKey: typeof pluginKey === 'string' ? pluginKey : null
  }
}

function getFailure(params: { reply: Reply; source: InstallSource }): string {
  const { reply, source } = params
  switch (reply.errorCode) {
    case 'plugin_system_disabled':
      return 'Plugins are turned off in Orca. Turn them on in Settings > Plugins, then sync again.'
    case 'plugin_not_found':
      return source.kind === 'catalog'
        ? `Orca can't find it in the catalog ${source.catalog}. Check in Settings > Plugins that the catalog is added.`
        : "Orca can't find the branch this plugin follows."
    case 'plugin_blocked':
      return 'Orca blocks this plugin.'
    case 'git_auth_failed':
      return "Git on this computer can't read the plugin's repo. Sign in to Git, then sync again."
    case 'runtime_unavailable':
      return "Orca didn't answer. Try again."
    default:
      return (
        reply.message.split('\n')[0]?.slice(0, MAX_MESSAGE_LENGTH) ||
        "Orca couldn't install this plugin. Try again."
      )
  }
}

function createApproveTodo(params: { key: string; plugin: PluginValue; source: InstallSource }): Todo {
  const { key, plugin, source } = params
  const todo = {
    id: `approvePlugin:${key}`,
    kind: 'approvePlugin',
    label: `Approve ${plugin.name}`
  } as const
  if (source.kind === 'git') {
    const ref = source.ref ? ` (${source.ref})` : ''
    return {
      ...todo,
      help: `Install it in Settings > Plugins from ${source.url}${ref}. Check what it may do, then approve it in Orca.`
    }
  }
  const help = 'Open its page and choose Install. Check what it may do, then approve it in Orca.'
  // Orca refuses links with a longer catalog address.
  if (source.catalog.length > MAX_CATALOG_LINK_LENGTH) return { ...todo, help }
  const url = `https://orca.dev/plugins/${key}?catalog=${encodeURIComponent(source.catalog)}`
  return { ...todo, help, url }
}

export function createReinstallTodo(params: { key: string; name: string }): Todo {
  return {
    id: `reinstallPlugin:${params.key}`,
    kind: 'reinstallPlugin',
    label: `Reinstall ${params.name}`,
    help: 'It comes from a folder on another computer. Copy that folder here and add it in Settings > Plugins.'
  }
}
