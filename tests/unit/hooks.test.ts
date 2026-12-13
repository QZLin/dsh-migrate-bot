import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runHooks } from '../../src/activities/hooks.ts'
import { parseConfig } from '../../src/config/load.ts'
import { checkout } from '../support/repository.ts'

for (const phase of ['beforeBump', 'afterBump', 'beforeChecks', 'afterChecks'] as const) {
  test(`hook ${phase} runs at the repository root with target context and without credentials`, () => {
    const repo = checkout({ '.gitignore': 'report.json\n', 'hook.cjs': `require('node:fs').writeFileSync('report.json', JSON.stringify({ cwd: process.cwd(), target: process.env.DSH_MIGRATE_TARGET_VERSION, tag: process.env.DSH_MIGRATE_TARGET_TAG, phase: process.env.DSH_MIGRATE_HOOK, status: process.env.DSH_MIGRATE_CHECK_STATUS, token: process.env.GITHUB_TOKEN }))` })
    try {
      runHooks(phase, { workdir: repo.work, config: parseConfig({ hooks: { [phase]: ['node hook.cjs'] } }), release: { tag: 'dsh-v0.3.0', version: '0.3.0' }, runDir: join(repo.work, '..', 'logs'), env: { ...process.env, GITHUB_TOKEN: 'test-token' }, checkStatus: 'fail' })
      assert.deepEqual(JSON.parse(readFileSync(join(repo.work, 'report.json'), 'utf8')), { cwd: repo.work, target: '0.3.0', tag: 'dsh-v0.3.0', phase, status: 'fail' })
    } finally {
      repo.cleanup()
    }
  })
}

test('a failed hook stops remaining commands and redacts its log', () => {
  const repo = checkout({ 'fail.cjs': "console.error('test-secret'); process.exit(1)" })
  try {
    const runDir = join(repo.work, '..', 'logs')
    assert.throws(() => runHooks('afterBump', { workdir: repo.work, config: parseConfig({ hooks: { afterBump: ['node fail.cjs', 'touch should-not-exist'] } }), release: { tag: 'dsh-v0.3.0', version: '0.3.0' }, runDir, secrets: ['test-secret'] }), /hook afterBump failed/)
    assert.doesNotMatch(readFileSync(join(runDir, 'hooks', 'afterBump.log'), 'utf8'), /test-secret/)
    assert.equal(repo.git(['status', '--short']).includes('should-not-exist'), false)
  } finally {
    repo.cleanup()
  }
})

test('afterChecks rejects changes to the verified tree', () => {
  const repo = checkout({ 'hook.cjs': "require('node:fs').writeFileSync('new-source.js', 'changed')" })
  try {
    assert.throws(() => runHooks('afterChecks', { workdir: repo.work, config: parseConfig({ hooks: { afterChecks: ['node hook.cjs'] } }), release: { tag: 'dsh-v0.3.0', version: '0.3.0' }, runDir: join(repo.work, '..', 'logs') }), /after verification/)
  } finally {
    repo.cleanup()
  }
})

test('a hook timeout stops the phase', () => {
  const repo = checkout({ 'hook.cjs': 'setInterval(() => {}, 1000)' })
  try {
    assert.throws(() => runHooks('beforeChecks', { workdir: repo.work, config: parseConfig({ hooks: { beforeChecks: ['node hook.cjs'] }, timeouts: { commandMs: 1000 } }), release: { tag: 'dsh-v0.3.0', version: '0.3.0' }, runDir: join(repo.work, '..', 'logs') }), /hook beforeChecks failed/)
  } finally {
    repo.cleanup()
  }
})
