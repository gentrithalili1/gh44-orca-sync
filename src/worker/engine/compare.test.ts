import { assert, test } from 'orca/testing'

import { hashValue, type Value } from '../repo'
import { compareItem, type CompareParams, type Comparison } from './compare'

type Options = {
  here: string | null
  repo: string | null
  /** The value both sides had at the last sync. */
  base?: string
  deletes?: CompareParams['part']['deletes']
  access?: CompareParams['access']
  merge?: CompareParams['part']['merge']
  isSame?: CompareParams['part']['isSame']
}

const toValue = (content: string | null): Value | null =>
  content === null ? null : { content, encoding: 'utf8' }
const hash = (content: string): string =>
  hashValue({ value: { content, encoding: 'utf8' }, storage: 'files' })

function compare({
  here,
  repo,
  base,
  deletes = 'both',
  access = 'full',
  merge,
  isSame
}: Options): Comparison {
  return compareItem({
    key: 'k',
    here: toValue(here),
    repo: toValue(repo),
    base: base === undefined ? null : { here: hash(base), repo: hash(base) },
    access,
    part: { storage: 'files', deletes, ...(merge && { merge }), ...(isSame && { isSame }) }
  })
}

/** "up", "down", "delete here", "delete in repo", "conflict", "same" or "ignored". */
function describe(comparison: Comparison): string {
  if (comparison.status !== 'change') return comparison.status
  if (comparison.value !== null) return comparison.direction
  return comparison.direction === 'down' ? 'delete here' : 'delete in repo'
}

test('without an earlier sync the repo wins', () => {
  assert.equal(describe(compare({ here: 'a', repo: null })), 'up')
  assert.equal(describe(compare({ here: null, repo: 'a' })), 'down')
  assert.equal(describe(compare({ here: 'a', repo: 'b' })), 'down')
  assert.equal(describe(compare({ here: 'a', repo: 'a' })), 'same')
})

test('after a sync the side that changed wins, and both is a conflict', () => {
  assert.equal(describe(compare({ here: 'a', repo: 'b', base: 'a' })), 'down')
  assert.equal(describe(compare({ here: 'b', repo: 'a', base: 'a' })), 'up')
  assert.equal(describe(compare({ here: 'b', repo: 'c', base: 'a' })), 'conflict')
  assert.equal(describe(compare({ here: 'b', repo: 'b', base: 'a' })), 'same')
})

test('a delete follows the rule of the part', () => {
  const goneHere = { here: null, repo: 'a', base: 'a' }
  const goneInRepo = { here: 'a', repo: null, base: 'a' }
  assert.equal(describe(compare({ ...goneHere, deletes: 'both' })), 'delete in repo')
  assert.equal(describe(compare({ ...goneInRepo, deletes: 'both' })), 'delete here')
  assert.equal(describe(compare({ ...goneHere, deletes: 'uploadOnly' })), 'delete in repo')
  assert.equal(describe(compare({ ...goneInRepo, deletes: 'uploadOnly' })), 'ignored')
  assert.equal(describe(compare({ ...goneInRepo, here: 'b', deletes: 'uploadOnly' })), 'up')
  assert.equal(describe(compare({ ...goneHere, deletes: 'none' })), 'down')
  assert.equal(describe(compare({ ...goneInRepo, deletes: 'none' })), 'up')
  assert.equal(describe(compare({ ...goneHere, repo: 'b', deletes: 'both' })), 'conflict')
  assert.equal(describe(compare({ ...goneInRepo, here: 'b', deletes: 'both' })), 'conflict')
})

test('download only never uploads, deletes or conflicts', () => {
  const access = 'downloadOnly'
  assert.equal(describe(compare({ here: 'b', repo: 'a', base: 'a', access })), 'ignored')
  assert.equal(describe(compare({ here: 'a', repo: null, access })), 'ignored')
  assert.equal(describe(compare({ here: 'a', repo: null, base: 'a', access })), 'ignored')
  assert.equal(describe(compare({ here: null, repo: 'a', base: 'a', access })), 'ignored')
  assert.equal(describe(compare({ here: null, repo: null, base: 'a', access })), 'ignored')
  assert.equal(describe(compare({ here: 'b', repo: 'c', base: 'a', access })), 'down')
  assert.equal(describe(compare({ here: null, repo: 'a', access })), 'down')
})

test('a merge writes the sides that differ from it', () => {
  const merge = (): string => 'a+b'
  const both = compare({ here: 'a', repo: 'b', merge })
  assert(both.status === 'change')
  assert.deepEqual(
    [both.direction, both.shouldWriteHere, both.shouldWriteRepo, both.value?.content],
    ['both', true, true, 'a+b']
  )
  const onlyRepo = compare({ here: 'a+b', repo: 'b', merge })
  assert(onlyRepo.status === 'change')
  assert.deepEqual(
    [onlyRepo.direction, onlyRepo.shouldWriteHere, onlyRepo.shouldWriteRepo],
    ['up', false, true]
  )
  const onlyHere = compare({ here: 'a', repo: 'a+b', merge })
  assert(onlyHere.status === 'change')
  assert.deepEqual(
    [onlyHere.direction, onlyHere.shouldWriteHere, onlyHere.shouldWriteRepo],
    ['down', true, false]
  )
  assert.equal(compare({ here: 'a+b', repo: 'b', merge, access: 'downloadOnly' }).status, 'ignored')
  assert.equal(describe(compare({ here: 'b', repo: 'c', base: 'a', merge: () => null })), 'conflict')
})

test('asks isSame before merge, and later changes are measured per side', () => {
  const isSame = ({ here, repo }: { here: string; repo: string }): boolean =>
    here.toLowerCase() === repo.toLowerCase()
  const merge = (): string => assert.fail('merge was asked first')
  const same = compare({ here: 'a', repo: 'A', isSame, merge })
  assert(same.status === 'same' && same.base)
  const next = compareItem({
    key: 'k',
    here: toValue('a'),
    repo: toValue('B'),
    base: same.base,
    access: 'full',
    part: { storage: 'files', deletes: 'both', isSame }
  })
  assert.equal(describe(next), 'down')
})
