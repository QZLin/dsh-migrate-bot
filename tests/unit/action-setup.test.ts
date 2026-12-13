import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { REPO_ROOT } from '../../scripts/repo.ts'

test('pnpm setup resolves the Action manifest even when the consumer pins another version', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-action-'))
  try {
    const workspace = join(root, 'work', 'consumer')
    const actionPath = join(root, '_actions', 'bot', 'v3')
    mkdirSync(workspace, { recursive: true })
    mkdirSync(actionPath, { recursive: true })
    writeFileSync(join(workspace, 'package.json'), JSON.stringify({ packageManager: 'pnpm@12.22.0' }))
    writeFileSync(join(actionPath, 'package.json'), readFileSync(join(REPO_ROOT, 'package.json')))
    const action = parse(readFileSync(join(REPO_ROOT, 'action.yml'), 'utf8')) as { runs: { steps: Array<{ id?: string; run?: string; uses?: string; with?: Record<string, string> }> } }
    const script = action.runs.steps.find(step => step.id === 'pnpm')?.run
    assert.ok(script)
    const output = join(root, 'output')
    const result = spawnSync('bash', ['-e', '-c', script], {
      env: { ...process.env, GITHUB_WORKSPACE: workspace, GITHUB_ACTION_PATH: actionPath, GITHUB_OUTPUT: output },
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')))
    const setup = action.runs.steps.find(step => step.uses === 'pnpm/action-setup@v4')
    assert.equal(setup?.with?.package_json_file, '${{ steps.pnpm.outputs.manifest }}')
    assert.equal(setup?.with?.version, '${{ steps.pnpm.outputs.version }}')
    // pnpm/action-setup v4 reads path.join(GITHUB_WORKSPACE, package_json_file)
    // and rejects a packageManager version different from its version input.
    const manifest = JSON.parse(readFileSync(join(workspace, values.manifest!), 'utf8')) as { packageManager: string }
    assert.equal(manifest.packageManager, `pnpm@${values.version}`)
    assert.notEqual(manifest.packageManager, 'pnpm@12.22.0')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
