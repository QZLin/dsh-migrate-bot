import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeProposal } from '../../src/activities/merge.ts'
import { GitHubClient } from '../../src/github/client.ts'
import { proposal } from '../support/migration.ts'
import { FakeGitHub } from '../support/github.ts'

function setup() {
  const github = new FakeGitHub()
  const published = proposal(9)
  const pull = github.addPull({ number: 9, head: { ref: published.branch, sha: published.headSha } })
  const merge = (failed = false, mergeMethod: 'rebase' | 'merge' | 'squash' = 'squash') => mergeProposal(
    new GitHubClient('token', { GITHUB_API_URL: 'https://api.test' }, github.fetch),
    { owner: 'acme', name: 'plugin' },
    published,
    failed,
    'main',
    mergeMethod,
  )
  return { github, published, pull, merge }
}

test('automatic merging uses squash by default and recovers an interrupted success', async () => {
  const { github, pull, merge, published } = setup()
  assert.deepEqual(await merge(), { type: 'pull-request.closed', number: 9, merged: true })
  assert.equal(pull.merged, true)
  assert.deepEqual(github.requests.find(request => request.method === 'PUT')?.body, { sha: published.headSha, merge_method: 'squash' })
  assert.deepEqual(await merge(), { type: 'pull-request.closed', number: 9, merged: true })
  assert.equal(github.requests.filter(request => request.method === 'PUT').length, 1)
})

for (const mergeMethod of ['rebase', 'merge', 'squash'] as const) {
  test(`automatic merging supports the ${mergeMethod} merge method when configured`, async () => {
    const { github, merge, published } = setup()
    await merge(false, mergeMethod)
    assert.deepEqual(github.requests.find(request => request.method === 'PUT')?.body, { sha: published.headSha, merge_method: mergeMethod })
  })
}

for (const reason of ['failed', 'recorded draft', 'live draft', 'changed head', 'changed base', 'closed'] as const) {
  test(`automatic merging leaves a ${reason} proposal alone`, async () => {
    const { github, pull, published, merge } = setup()
    if (reason === 'recorded draft') published.draft = true
    if (reason === 'live draft') pull.draft = true
    if (reason === 'changed head') pull.head.sha = 'b'.repeat(40)
    if (reason === 'changed base') pull.base = 'other'
    if (reason === 'closed') pull.state = 'closed'
    const event = await merge(reason === 'failed')
    assert.equal(event.type, reason === 'closed' ? 'pull-request.closed' : 'merge.deferred')
    assert.equal(pull.merged, false)
    assert.equal(github.requests.some(request => request.method === 'PUT'), false)
  })
}

for (const status of [403, 405, 409]) {
  test(`a merge blocked with ${String(status)} stays open and can be retried`, async () => {
    const { github, pull, merge } = setup()
    github.mergeStatus = status
    const event = await merge()
    assert.equal(event.type, 'merge.deferred')
    assert.equal(event.type === 'merge.deferred' && event.detail.includes(String(status)), true)
    assert.equal(pull.state, 'open')
    github.mergeStatus = 200
    assert.equal((await merge()).type, 'pull-request.closed')
  })
}

test('GitHub checks the SHA atomically when the head changes between the read and the merge', async () => {
  const { github, published, pull } = setup()
  const fetchImpl: typeof fetch = async (url, init) => {
    if (init?.method === 'PUT') pull.head.sha = 'b'.repeat(40)
    return github.fetch(url, init)
  }
  const event = await mergeProposal(new GitHubClient('token', { GITHUB_API_URL: 'https://api.test' }, fetchImpl), { owner: 'acme', name: 'plugin' }, published, false, 'main', 'rebase')
  assert.equal(event.type, 'merge.deferred')
  assert.equal(pull.merged, false)
})

test('unexpected API failures remain errors', async () => {
  const { github, merge } = setup()
  github.mergeStatus = 500
  await assert.rejects(merge(), /500/)
})
