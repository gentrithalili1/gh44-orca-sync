import { assert, test } from 'orca/testing'

import type { Change, PartState, SettingsFileState, Skip } from '../../protocol'
import type { ReadyState } from '../types'
import {
  getAppliedParts,
  getChangeGroups,
  getNameDraft,
  getHeaderStatus,
  getPartCount,
  getPrimaryAction,
  getSettingsFileView,
  getTickedIds,
  hasNewShortcuts,
  isUploadPaused
} from './view-model'

const change = (id: string): Change => ({
  id,
  itemId: `item-${id}`,
  part: 'settings',
  direction: 'down',
  label: id,
  detail: ''
})
const skip: Skip = { id: 's', part: 'bots', label: 's', reason: 'failed', message: 'x' }
const settingsFile: SettingsFileState = {
  status: 'on',
  control: 'button',
  isManaged: false,
  shouldRestart: false,
  steps: []
}
const bots: PartState = {
  id: 'bots',
  isOn: true,
  count: 12,
  groups: [
    { id: 'planner', label: 'Planner', isOn: true },
    { id: 'scout', label: 'Scout', isOn: true }
  ]
}
const ready = (over: Partial<ReadyState> = {}): ReadyState => ({
  status: 'ready',
  repo: 'acme/data',
  login: 'acme',
  syncedAt: null,
  parts: [bots],
  changes: [],
  skips: [],
  todos: [],
  settingsFile,
  ...over
})

test('header: changes win over skips, and nothing left is up to date', () => {
  assert.deepEqual(getHeaderStatus(ready({ changes: [change('a')], skips: [skip] })), {
    kind: 'changes',
    count: 1
  })
  assert.deepEqual(getHeaderStatus(ready({ skips: [skip] })), { kind: 'skipped', count: 1 })
  assert.deepEqual(getHeaderStatus(ready()), { kind: 'upToDate' })
})

test('ticked: everything at first, without the ones turned off', () => {
  const changes = [change('a'), change('b')]
  assert.deepEqual(getTickedIds({ changes, untickedItemIds: [] }), ['a', 'b'])
  assert.deepEqual(getTickedIds({ changes, untickedItemIds: ['item-a', 'item-gone'] }), ['b'])
})

test('main button: applies on Changes, is off at 0, and syncs elsewhere', () => {
  const app = ready({ changes: [change('a')] })
  assert.deepEqual(getPrimaryAction({ app, tab: 'changes', untickedItemIds: [] }), {
    kind: 'apply',
    count: 1
  })
  assert.deepEqual(getPrimaryAction({ app, tab: 'changes', untickedItemIds: ['item-a'] }), {
    kind: 'apply',
    count: 0
  })
  assert.deepEqual(getPrimaryAction({ app, tab: 'overview', untickedItemIds: [] }), { kind: 'review' })
  assert.deepEqual(getPrimaryAction({ app: ready(), tab: 'changes', untickedItemIds: [] }), {
    kind: 'check'
  })
})

test('part count: the total, or how many of its groups are on', () => {
  assert.deepEqual(getPartCount(bots), { kind: 'all', count: 12 })
  const [first, second] = bots.groups
  assert.ok(first && second)
  const part = { ...bots, groups: [first, { ...second, isOn: false }] }
  assert.deepEqual(getPartCount(part), { kind: 'some', on: 1, total: 2 })
})

test('a switch shows its new value while it is being saved', () => {
  const save = (selection: { part: 'bots'; group?: string; isOn: boolean }) =>
    getAppliedParts({ parts: [bots], busy: { kind: 'selection', selection } })[0]
  assert.equal(save({ part: 'bots', isOn: false })?.isOn, false)
  const grouped = save({ part: 'bots', group: 'scout', isOn: false })
  assert.equal(grouped?.isOn, true)
  assert.deepEqual(
    grouped?.groups.map((group) => group.isOn),
    [true, false]
  )
  assert.deepEqual(getAppliedParts({ parts: [bots], busy: null }), [bots])
})

const view = (over: Partial<SettingsFileState>) => getSettingsFileView({ ...settingsFile, ...over })

test('settings file: Turn on only when off, Turn off only for what the plugin added', () => {
  assert.equal(view({ status: 'off' }).action, 'turnOn')
  assert.equal(view({ status: 'unknown' }).action, 'turnOn')
  assert.equal(view({ status: 'on' }).action, null)
  assert.equal(view({ status: 'on', isManaged: true }).action, 'turnOff')
  assert.equal(view({ status: 'off', isManaged: true, shouldRestart: true }).action, 'turnOff')
  assert.equal(view({ status: 'off', isManaged: true }).action, 'turnOn')
})

test('settings file: manual systems get steps and no button', () => {
  const manual = view({ status: 'off', control: 'manual', steps: ['One'] })
  assert.equal(manual.action, null)
  assert.deepEqual(manual.steps, ['One'])
  assert.deepEqual(view({ status: 'on', control: 'manual', steps: ['One'] }).steps, [])
})

test('settings file: the tab dot shows when it is off or waits for a restart', () => {
  assert.equal(view({ status: 'off' }).hasDot, true)
  assert.equal(view({ shouldRestart: true }).hasDot, true)
  assert.equal(view({ status: 'unknown' }).hasDot, false)
  assert.equal(view({}).hasDot, false)
})

test('repo name: suggested, unless that repo is already there', () => {
  const app = {
    status: 'notConnected' as const,
    login: 'acme',
    suggestedName: 'data',
    found: null
  }
  assert.equal(getNameDraft({ app, nameDraft: null }), 'data')
  assert.equal(getNameDraft({ app, nameDraft: 'mine' }), 'mine')
  const found = { fullName: 'acme/data', syncedAt: null }
  assert.equal(getNameDraft({ app: { ...app, found }, nameDraft: null }), '')
})

test('a changed item keeps its tick state under its new change id', () => {
  const changed = { ...change('a'), id: 'a2' }
  assert.deepEqual(getTickedIds({ changes: [changed], untickedItemIds: ['item-a'] }), [])
})

test('settings file: Check when it is not known to be on, unless a restart comes first', () => {
  assert.equal(view({ status: 'unknown' }).canCheck, true)
  assert.equal(view({ status: 'off' }).canCheck, true)
  assert.equal(view({ status: 'off', control: 'manual' }).canCheck, true)
  assert.equal(view({ status: 'on' }).canCheck, false)
  assert.equal(view({ status: 'off', shouldRestart: true }).canCheck, false)
})

test('Settings says it is not uploading while it is on without a working file', () => {
  const settings: PartState = { id: 'settings', isOn: true, count: 1, groups: [] }
  const off = { ...settingsFile, status: 'off' as const }
  assert.equal(isUploadPaused({ part: settings, settingsFile: off }), true)
  assert.equal(isUploadPaused({ part: settings, settingsFile: { ...off, status: 'unknown' } }), true)
  assert.equal(isUploadPaused({ part: settings, settingsFile }), false)
  assert.equal(isUploadPaused({ part: { ...settings, isOn: false }, settingsFile: off }), false)
  assert.equal(isUploadPaused({ part: bots, settingsFile: off }), false)
})

test('new shortcuts need a restart only when they were written on this computer', () => {
  const shortcut = (direction: Change['direction']): Change => ({
    ...change('a'),
    part: 'shortcuts',
    direction
  })
  const app = ready()
  assert.equal(hasNewShortcuts({ applied: [shortcut('down')], app }), true)
  assert.equal(hasNewShortcuts({ applied: [shortcut('both')], app }), true)
  assert.equal(hasNewShortcuts({ applied: [shortcut('up')], app }), false)
  assert.equal(hasNewShortcuts({ applied: [change('a')], app }), false)
  const failedSkip: Skip = { id: 'f', part: 'shortcuts', label: 'a', reason: 'failed', message: 'x' }
  assert.equal(hasNewShortcuts({ applied: [shortcut('down')], app: ready({ skips: [failedSkip] }) }), false)
  const again = ready({ changes: [shortcut('down')] })
  assert.equal(hasNewShortcuts({ applied: [shortcut('down')], app: again }), false)
})

test('every change that would be applied is shown in exactly one group', () => {
  const changes = (['up', 'both', 'down'] as const).map((direction) => ({ ...change(direction), direction }))
  const groups = getChangeGroups(changes)
  assert.deepEqual(
    groups.map((group) => group.direction),
    ['down', 'up', 'both']
  )
  const shownIds = groups.flatMap((group) => group.changes.map((shown) => shown.id))
  assert.deepEqual(shownIds.toSorted(), getTickedIds({ changes, untickedItemIds: [] }).toSorted())
  assert.deepEqual(getChangeGroups([]), [])
})
