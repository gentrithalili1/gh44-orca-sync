import { assert, test } from 'orca/testing'

import { isRepoName, isRepoPath } from './repo-name'

test('accepts plain repo names', () => {
  assert.equal(isRepoName('gh44-orca-data'), true)
  assert.equal(isRepoName('my.repo_2'), true)
})

test('refuses names GitHub or git would misread', () => {
  for (const name of ['', '.', '..', '-x', 'a b', 'a/b', 'é']) assert.equal(isRepoName(name), false)
})

test('accepts a name with or without its owner', () => {
  assert.equal(isRepoPath('acme/data'), true)
  assert.equal(isRepoPath('data'), true)
  for (const path of ['acme/', '/data', 'a/b/c', '../data']) assert.equal(isRepoPath(path), false)
})
