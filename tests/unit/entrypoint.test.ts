import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parse } from 'yaml'
import { loadConfigFile } from '../../src/config/load.ts'
import { appRootFrom } from '../../src/paths.ts'

const root = appRootFrom(import.meta.url)
const entrypoint = resolve(root, 'action/entrypoint.sh')

/**
 * The entrypoint is bash with arrays. A bash that cannot run one cannot run it,
 * so the platform's own limitation is reported as a skip rather than a defect:
 * CI runs it on Linux, where every bash this Action supports has arrays.
 */
const bashRunsArrays = spawnSync('bash', ['-c', 'a=(1 2); test "${a[1]}" = 2'], { encoding: 'utf8' }).status === 0
const withoutArrays = bashRunsArrays ? false : 'this platform\'s bash has no arrays'

/** Run the entrypoint with a stand-in CLI and return the arguments it received. */
function argv(inputs: Record<string, string>, args: string[] = []): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-entry-'))
  try {
    const out = join(dir, 'argv.json')
    const cli = join(dir, 'cli.mjs')
    writeFileSync(cli, "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.env.ARGV_OUT, JSON.stringify(process.argv.slice(2)))\n")
    const result = spawnSync('bash', [entrypoint, ...args], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', HOME: dir, GITHUB_WORKSPACE: dir, GITHUB_ACTION_PATH: root, DSH_MIGRATE_CLI: cli, ARGV_OUT: out, ...inputs },
    })
    assert.equal(result.status, 0, result.stderr)
    return (JSON.parse(readFileSync(out, 'utf8')) as string[]).map(arg => arg.replace(dir, '<workspace>'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the inputs of a run become its arguments, and an empty input none', { skip: withoutArrays }, () => {
  assert.deepEqual(argv({ INPUT_WORKDIR: '.', INPUT_CONFIG_FILE: 'cfg.yml', INPUT_TARGET: '', INPUT_FORCE: 'true', INPUT_SKIP_GITHUB: 'false' }), [
    'bump', '--workdir', '<workspace>/.', '--config-file=cfg.yml', '--force',
  ])
})

test('the command input chooses the verb, and every input it has is mapped', { skip: withoutArrays }, () => {
  assert.equal(argv({ INPUT_COMMAND: 'check', INPUT_TARGET: '0.2.0' })[0], 'check')
  assert.deepEqual(argv({ INPUT_COMMAND: 'check', INPUT_TARGET: '0.2.0' }), ['check', '--workdir', '<workspace>/.', '--target=0.2.0'])
})

test('arguments given to the entrypoint pass through unchanged', () => {
  assert.deepEqual(argv({ INPUT_COMMAND: 'bump' }, ['status']), ['status'])
})

test('an entrypoint that cannot locate the Action checkout fails instead of guessing', { skip: withoutArrays }, () => {
  const result = spawnSync('bash', [entrypoint], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: tmpdir() } })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /GITHUB_ACTION_PATH is not set/)
})

test('every input the action declares is mapped by the manifest and the entrypoint', () => {
  const action = parse(readFileSync(resolve(root, 'action.yml'), 'utf8')) as {
    inputs: Record<string, unknown>
    runs: { using: string; steps: Array<{ env?: Record<string, string> }> }
  }
  const script = readFileSync(entrypoint, 'utf8')
  const mapped = new Set(action.runs.steps.flatMap(step => Object.keys(step.env ?? {})))
  for (const input of Object.keys(action.inputs)) {
    const name = `INPUT_${input.toUpperCase()}`
    assert.ok(mapped.has(name), `${input} is declared but the composite step does not pass ${name}`)
    assert.ok(script.includes(name), `${input} is declared but the entrypoint does not read ${name}`)
  }
  assert.equal(action.runs.using, 'composite')
})

test('inline YAML is passed as one literal argument, including shell syntax and newlines', { skip: withoutArrays }, () => {
  const source = 'hooks:\n  afterBump:\n    - echo "$(touch should-not-run)"\n    - echo `literal`\n'
  assert.deepEqual(argv({ INPUT_CONFIG: source }), ['bump', '--workdir', '<workspace>/.', `--config=${source}`])
})

test('the reusable workflow forwards both configuration sources to the Action', () => {
  const workflow = parse(readFileSync(resolve(root, '.github/workflows/migrate.yml'), 'utf8')) as {
    on: { workflow_call: { inputs: Record<string, { default: string }> } }
    jobs: { bump: { steps: Array<{ id?: string; with?: Record<string, string> }> } }
  }
  const inputs = workflow.on.workflow_call.inputs
  assert.equal(inputs.config_file?.default, '')
  assert.equal(inputs.config?.default, '')
  const action = workflow.jobs.bump.steps.find(step => step.id === 'action')
  assert.equal(action?.with?.config_file, '${{ inputs.config_file }}')
  assert.equal(action?.with?.config, '${{ inputs.config }}')
})

test('the selftest passes its configuration file through the Action inputs', { skip: withoutArrays }, () => {
  const workflow = parse(readFileSync(resolve(root, '.github/workflows/selftest.yml'), 'utf8')) as {
    jobs: { composite: { steps: Array<{ uses?: string; with?: Record<string, string> }> } }
  }
  const inputs = workflow.jobs.composite.steps.find(step => step.uses === './')?.with
  assert.ok(inputs)
  assert.equal(inputs.config, undefined)
  assert.ok(inputs.config_file)
  const config = loadConfigFile(resolve(root, inputs.workdir!, inputs.config_file))
  assert.equal(config.checks.boot.enabled, false)
  assert.equal(config.checks.web.enabled, false)
  const environment = Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]))
  assert.ok(argv(environment).includes(`--config-file=${inputs.config_file}`))
})
