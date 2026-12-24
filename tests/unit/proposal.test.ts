import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { maintainerCommits, publishProposal, PROPOSAL_BRANCH } from '../../src/activities/proposal.ts'
import { excludeIgnoredPaths } from '../../src/git/worktree.ts'
import { GitHubClient } from '../../src/github/client.ts'
import { PROPOSAL_MARKER } from '../../src/github/templates.ts'
import { checkout } from '../support/repository.ts'
import { FakeGitHub } from '../support/github.ts'
import { contextOf, input, proposal } from '../support/migration.ts'

const ENV = { GITHUB_API_URL: 'https://api.test' }
const DOCUMENTS = { title: 'Bump @acme/plugin to DeepSeek Harness 0.2.0', issue: `${PROPOSAL_MARKER}\nissue body`, pullRequest: `${PROPOSAL_MARKER}\npull request body` }

function migrated(work: string): void {
  writeFileSync(join(work, 'index.js'), 'export const apply = () => {}\n')
  excludeIgnoredPaths(work)
}

test('by default a proposal creates only a branch and a pull request, and a retry creates none again', async () => {
  const repo = checkout()
  const github = new FakeGitHub()
  try {
    migrated(repo.work)
    const deps = { workdir: repo.work, github: new GitHubClient('token', ENV, github.fetch), repository: { owner: 'acme', name: 'plugin' }, defaultBranch: 'main' }
    const context = contextOf(input('0.2.0'), [])
    const first = await publishProposal(deps, context, DOCUMENTS, false)
    assert.equal(first.event.type, 'proposal.published')
    const published = first.event.type === 'proposal.published' ? first.event.proposal : undefined
    assert.equal(published?.branch, PROPOSAL_BRANCH)
    assert.equal(published?.issue, undefined)
    assert.equal(repo.git(['rev-parse', `refs/heads/${PROPOSAL_BRANCH}`], repo.remote), published?.headSha)
    const files = repo.git(['show', '--name-only', '--format=', PROPOSAL_BRANCH], repo.remote).split('\n')
    assert.deepEqual(files, ['index.js'])
    assert.equal(repo.git(['log', '-1', '--format=%an', PROPOSAL_BRANCH], repo.remote), 'dsh-migrate[bot]')

    const pull = github.pulls.get(published?.pullRequest.number ?? 0)
    assert.equal(pull?.head.ref, PROPOSAL_BRANCH)
    assert.equal(pull?.base, 'main')
    assert.match(pull?.body ?? '', /issue body/)
    assert.doesNotMatch(pull?.body ?? '', /Closes #/)
    assert.doesNotMatch(pull?.body ?? '', /Workflow changes left out/)
    assert.equal(github.issues.size, 0)
    assert.equal(github.requests.some(request => request.path.includes('/issues')), false)

    // The job died after the effects and before the log was pushed: the retry
    // starts from a fresh checkout and must find what the first attempt made.
    repo.git(['checkout', '--quiet', 'main'])
    migrated(repo.work)
    const retry = await publishProposal(deps, context, DOCUMENTS, false)
    const again = retry.event.type === 'proposal.published' ? retry.event.proposal : undefined
    assert.equal(again?.issue, undefined)
    assert.equal(again?.pullRequest.number, published?.pullRequest.number)
    assert.equal(github.issues.size, 0)
    assert.equal(github.pulls.size, 1)
  } finally {
    repo.cleanup()
  }
})

test('with createIssue enabled, a proposal is one branch, one issue and one pull request, and a retry creates none again', async () => {
  const repo = checkout()
  const github = new FakeGitHub()
  try {
    migrated(repo.work)
    const deps = { workdir: repo.work, github: new GitHubClient('token', ENV, github.fetch), repository: { owner: 'acme', name: 'plugin' }, defaultBranch: 'main', createIssue: true }
    const context = contextOf(input('0.2.0'), [])
    const first = await publishProposal(deps, context, DOCUMENTS, false)
    assert.equal(first.event.type, 'proposal.published')
    const published = first.event.type === 'proposal.published' ? first.event.proposal : undefined
    assert.equal(published?.branch, PROPOSAL_BRANCH)

    const pull = github.pulls.get(published?.pullRequest.number ?? 0)
    assert.match(pull?.body ?? '', new RegExp(`Closes #${String(published?.issue?.number)}`))
    assert.doesNotMatch(pull?.body ?? '', /Workflow changes left out/)

    repo.git(['checkout', '--quiet', 'main'])
    migrated(repo.work)
    const retry = await publishProposal(deps, context, DOCUMENTS, false)
    const again = retry.event.type === 'proposal.published' ? retry.event.proposal : undefined
    assert.deepEqual([again?.issue?.number, again?.pullRequest.number], [published?.issue?.number, published?.pullRequest.number])
    assert.equal(github.issues.size, 1)
    assert.equal(github.pulls.size, 1)
  } finally {
    repo.cleanup()
  }
})

test('the proposal carries the default branch\'s workflows, and names the workflow changes it leaves out', async () => {
  const repo = checkout()
  const github = new FakeGitHub()
  try {
    mkdirSync(join(repo.work, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(repo.work, '.github', 'workflows', 'dsh-migrate.yml'), 'name: migrate v1\n')
    writeFileSync(join(repo.work, '.github', 'workflows', 'old.yml'), 'name: old\n')
    repo.git(['add', '-A'])
    repo.git(['commit', '--quiet', '-m', 'workflows'])
    repo.git(['push', '--quiet', 'origin', 'HEAD:main'])
    // While the migration runs, a maintainer changes the workflows on main.
    const maintainer = repo.clone()
    writeFileSync(join(maintainer, '.github', 'workflows', 'dsh-migrate.yml'), 'name: migrate v2\n')
    repo.git(['rm', '-q', '.github/workflows/old.yml'], maintainer)
    writeFileSync(join(maintainer, '.github', 'workflows', 'new.yml'), 'name: new\n')
    repo.git(['add', '-A'], maintainer)
    repo.git(['commit', '--quiet', '-m', 'update workflows'], maintainer)
    repo.git(['push', '--quiet', 'origin', 'HEAD:main'], maintainer)

    migrated(repo.work)
    // The migration changed a workflow too.
    writeFileSync(join(repo.work, '.github', 'workflows', 'ci.yml'), 'name: ci\n')
    const deps = { workdir: repo.work, github: new GitHubClient('token', ENV, github.fetch), repository: { owner: 'acme', name: 'plugin' }, defaultBranch: 'main', createIssue: true }
    const result = await publishProposal(deps, contextOf(input('0.2.0'), []), DOCUMENTS, false)
    const published = result.event.type === 'proposal.published' ? result.event.proposal : undefined

    assert.equal(repo.git(['diff', '--name-only', 'main', PROPOSAL_BRANCH, '--', '.github/workflows'], repo.remote), '')
    assert.deepEqual(repo.git(['diff', '--name-only', 'main', PROPOSAL_BRANCH], repo.remote).split('\n'), ['index.js'])
    for (const body of [github.pulls.get(published?.pullRequest.number ?? 0)?.body, github.issues.get(published?.issue?.number ?? 0)?.body]) {
      assert.match(body ?? '', /## Workflow changes left out/)
      assert.match(body ?? '', /- `\.github\/workflows\/ci\.yml`/)
      assert.match(body ?? '', /\+name: ci/)
      assert.doesNotMatch(body ?? '', /dsh-migrate\.yml|new\.yml/)
    }
  } finally {
    repo.cleanup()
  }
})

test('an inherited proposal is updated in place, not opened again', async () => {
  const repo = checkout()
  const github = new FakeGitHub()
  try {
    const old = proposal(12)
    github.addIssue({ number: old.issue!.number, title: 'old', body: 'old' })
    github.addPull({ number: old.pullRequest.number, title: 'old', head: { ref: PROPOSAL_BRANCH, sha: 'c'.repeat(40) } })
    migrated(repo.work)
    const deps = { workdir: repo.work, github: new GitHubClient('token', ENV, github.fetch), repository: { owner: 'acme', name: 'plugin' }, defaultBranch: 'main', createIssue: true }
    const result = await publishProposal(deps, contextOf(input('0.2.1', { proposal: old }), []), { ...DOCUMENTS, title: 'Bump to 0.2.1' }, false)
    const updated = result.event.type === 'proposal.published' ? result.event.proposal : undefined
    assert.deepEqual([updated?.issue?.number, updated?.pullRequest.number], [old.issue!.number, old.pullRequest.number])
    assert.equal(github.pulls.get(old.pullRequest.number)?.title, 'Bump to 0.2.1')
    assert.equal(github.issues.get(old.issue!.number)?.title, 'Bump to 0.2.1')
    assert.equal(github.requests.filter(request => request.method === 'POST' && request.path.endsWith('/pulls')).length, 0)
  } finally {
    repo.cleanup()
  }
})

for (const [initialDraft, nextDraft] of [[false, true], [true, false], [true, true]] as const) {
  test(`an inherited proposal changes draft state ${String(initialDraft)} -> ${String(nextDraft)} through GitHub's supported API`, async () => {
    const repo = checkout()
    const github = new FakeGitHub()
    try {
      const old = proposal(12, initialDraft)
      github.addIssue({ number: old.issue!.number, title: 'old', body: 'old' })
      github.addPull({ number: old.pullRequest.number, draft: initialDraft, head: { ref: PROPOSAL_BRANCH, sha: 'c'.repeat(40) } })
      migrated(repo.work)
      const deps = { workdir: repo.work, github: new GitHubClient('token', ENV, github.fetch), repository: { owner: 'acme', name: 'plugin' }, defaultBranch: 'main', createIssue: true }
      const result = await publishProposal(deps, contextOf(input('0.2.1', { proposal: old }), []), DOCUMENTS, nextDraft)
      assert.equal(github.pulls.get(old.pullRequest.number)?.draft, nextDraft)
      assert.equal(result.event.type === 'proposal.published' && result.event.proposal.draft, nextDraft)
      const conversions = github.requests.filter(request => request.path === '/graphql')
      assert.equal(conversions.length, initialDraft === nextDraft ? 0 : 1)
      if (conversions.length === 1) {
        const mutation = nextDraft ? 'convertPullRequestToDraft' : 'markPullRequestReadyForReview'
        assert.ok(JSON.stringify(conversions[0]?.body).includes(mutation))
      }
      // A repeated publish sees the actual state and does not convert twice.
      await publishProposal(deps, contextOf(input('0.2.1', { proposal: old }), []), DOCUMENTS, nextDraft)
      assert.equal(github.requests.filter(request => request.path === '/graphql').length, conversions.length)
    } finally {
      repo.cleanup()
    }
  })
}

test('only commits this Action did not author count as maintainer commits', async () => {
  const github = new FakeGitHub()
  const open = proposal(9)
  github.addPull({
    number: 9,
    head: { ref: PROPOSAL_BRANCH, sha: 'd'.repeat(40) },
    commits: [
      { login: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' },
      { login: 'maintainer', email: 'maintainer@example.test' },
    ],
  })
  const count = await maintainerCommits(new GitHubClient('token', ENV, github.fetch), { owner: 'acme', name: 'plugin' }, open.pullRequest.number)
  assert.equal(count, 1)
})

for (const inherited of [false, true]) {
  test(`a repository with Issues disabled publishes and reuses a PR (${inherited ? 'inherited' : 'first run'})`, async () => {
    const repo = checkout()
    const github = new FakeGitHub()
    github.hasIssues = false
    try {
      const old = inherited ? proposal(12) : undefined
      if (old !== undefined) github.addPull({ number: old.pullRequest.number, head: { ref: PROPOSAL_BRANCH, sha: 'c'.repeat(40) } })
      migrated(repo.work)
      const deps = { workdir: repo.work, github: new GitHubClient('token', ENV, github.fetch), repository: { owner: 'acme', name: 'plugin' }, defaultBranch: 'main', createIssue: true }
      const context = contextOf(input('0.2.1', old === undefined ? {} : { proposal: old }), [])
      const first = await publishProposal(deps, context, DOCUMENTS, true)
      assert.equal(first.event.type, 'proposal.published')
      if (first.event.type !== 'proposal.published') return
      assert.equal(first.event.proposal.issue, undefined)
      const pull = github.pulls.get(first.event.proposal.pullRequest.number)
      assert.equal(pull?.draft, true)
      assert.match(pull?.body ?? '', /issue body/)
      assert.doesNotMatch(pull?.body ?? '', /Closes #/)
      assert.equal(github.requests.some(request => request.path.includes('/issues')), false)
      // Retry after effects but before state persistence, then supersede the
      // persisted PR-only proposal. Both must keep the same pull request.
      repo.git(['checkout', '--quiet', 'main'])
      migrated(repo.work)
      await publishProposal(deps, context, DOCUMENTS, true)
      await publishProposal(deps, contextOf(input('0.2.2', { proposal: first.event.proposal }), []), DOCUMENTS, false)
      assert.equal(github.pulls.size, 1)
      assert.equal(pull?.draft, false)
      // Enabling Issues later adds the companion record without replacing the PR.
      github.hasIssues = true
      const enabled = await publishProposal(deps, contextOf(input('0.2.3', { proposal: first.event.proposal }), []), DOCUMENTS, false)
      assert.equal(enabled.event.type === 'proposal.published' && enabled.event.proposal.issue !== undefined, true)
      assert.equal(github.issues.size, 1)
      assert.equal(github.pulls.size, 1)
    } finally {
      repo.cleanup()
    }
  })
}
