import { assert, test } from 'orca/testing'

import type { ReadyState } from '../types'
import { createPanelState, getLineViewsAfter, getStateAfterAnswer, toggleId } from './state'

const ready: ReadyState = {
  status: 'ready',
  repo: 'acme/data',
  login: 'acme',
  syncedAt: null,
  parts: [],
  changes: [{ id: 'a', itemId: 'item-a', part: 'settings', direction: 'up', label: 'a', detail: '' }],
  skips: [],
  todos: [],
  settingsFile: {
    status: 'on',
    control: 'button',
    isManaged: false,
    shouldRestart: false,
    steps: []
  }
}

test('an unticked item stays unticked whatever the next answers say', () => {
  const before = {
    ...createPanelState(),
    app: ready,
    busy: { kind: 'check' as const },
    untickedItemIds: ['item-a', 'item-b']
  }
  const checked = getStateAfterAnswer({ state: before, app: ready })
  assert.equal(checked.busy, null)
  assert.deepEqual(checked.untickedItemIds, ['item-a', 'item-b'])
  const signedOut = getStateAfterAnswer({
    state: checked,
    app: { status: 'signedOut', command: 'x', reason: 'notSignedIn' }
  })
  assert.deepEqual(getStateAfterAnswer({ state: signedOut, app: ready }).untickedItemIds, [
    'item-a',
    'item-b'
  ])
})

test('another repo starts with everything ticked', () => {
  const before = { ...createPanelState(), app: ready, untickedItemIds: ['item-a'] }
  const app = { status: 'notConnected' as const, login: 'acme', suggestedName: 'data', found: null }
  assert.deepEqual(getStateAfterAnswer({ state: before, app }).untickedItemIds, [])
})

test('opened lines are kept only while their change is on the list', () => {
  const shown = { status: 'ready' as const, views: [] }
  const before = { ...createPanelState(), app: ready, lineViews: { a: shown, gone: shown } }
  assert.deepEqual(getStateAfterAnswer({ state: before, app: ready }).lineViews, { a: shown })
})

test('lines that arrive after their change is gone are dropped', () => {
  const view = { status: 'ready' as const, views: [] }
  const waiting = { ...createPanelState(), lineViews: { a: { status: 'loading' as const } } }
  assert.deepEqual(getLineViewsAfter({ state: waiting, id: 'a', view }), { a: view })
  assert.deepEqual(getLineViewsAfter({ state: createPanelState(), id: 'a', view }), {})
})

test('moving to another screen starts it fresh', () => {
  const before = {
    ...createPanelState(),
    app: ready,
    tab: 'settings' as const,
    setupMode: 'existing' as const,
    openIds: ['repo'],
    repoDraft: 'acme/old'
  }
  const after = getStateAfterAnswer({
    state: before,
    app: { status: 'notConnected', login: 'acme', suggestedName: 'data', found: null }
  })
  assert.equal(after.tab, 'overview')
  assert.equal(after.setupMode, 'auto')
  assert.equal(after.repoDraft, '')
  assert.deepEqual(after.openIds, [])
})

test('the same screen keeps its tab and what is unfolded', () => {
  const before = { ...createPanelState(), app: ready, tab: 'changes' as const, openIds: ['bots'] }
  const after = getStateAfterAnswer({ state: before, app: ready })
  assert.equal(after.tab, 'changes')
  assert.deepEqual(after.openIds, ['bots'])
})

test('toggleId adds and removes', () => {
  assert.deepEqual(toggleId({ ids: ['a'], id: 'b' }), ['a', 'b'])
  assert.deepEqual(toggleId({ ids: ['a', 'b'], id: 'a' }), ['b'])
})
