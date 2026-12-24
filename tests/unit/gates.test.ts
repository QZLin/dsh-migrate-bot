import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verifyChangelog } from '../../scripts/verify-changelog.ts'
import { nonLatinLetters } from '../../scripts/verify-english.ts'
import { checkModule, runtimeImports } from '../../scripts/verify-pure-core.ts'
import { ACTION_REPOSITORY, readReleaseFiles, verifyRelease } from '../../scripts/verify-release.ts'
import { verifyAction, verifyActionSource, verifyWorkflowSource, verifyWorkflows } from '../../scripts/verify-workflows.ts'

const ACTION_YML = readReleaseFiles().actionYml

test('verify-changelog accepts a generated changelog', () => {
  const source = '# Changelog\n\nintro\n\n## v0.2.0 (2026-01-01)\n\n### Feat\n\n- a thing\n\n## v0.1.0 (2026-01-01)\n\n### Feat\n\n- first\n'
  const result = verifyChangelog(source)
  assert.deepEqual(result.violations, [])
  assert.equal(result.releases, 2)
})

test('verify-changelog allows the Unreleased section a full regeneration emits', () => {
  const source = '# Changelog\n\n## Unreleased\n\n### Feat\n\n- pending\n\n## v0.1.0 (2026-01-01)\n\n### Feat\n\n- first\n'
  assert.deepEqual(verifyChangelog(source).violations, [])
})

test('verify-changelog rejects a duplicated header', () => {
  const source = '# Changelog\n\n## v0.1.0 (2026-01-01)\n\n### Feat\n\n- first\n\n# Changelog\n\n## v0.0.9 (2026-01-01)\n\n### Feat\n\n- older\n'
  const { violations } = verifyChangelog(source)
  assert.equal(violations.length, 1)
  assert.match(violations[0]?.detail ?? '', /appears 2 times/)
})

test('verify-changelog rejects a missing header and a misplaced one', () => {
  const missing = verifyChangelog('## v0.1.0 (2026-01-01)\n')
  assert.match(missing.violations[0]?.detail ?? '', /missing/)
  const offset = verifyChangelog('intro\n\n# Changelog\n\n## v0.1.0 (2026-01-01)\n')
  assert.match(offset.violations[0]?.detail ?? '', /must be the first line/)
})

test('verify-changelog rejects a hand-written section beside generated ones', () => {
  const source = '# Changelog\n\n## [0.1.0] — 2026-01-01\n\n### Added\n\n- hand written\n'
  assert.match(verifyChangelog(source).violations[0]?.detail ?? '', /unexpected section/)
})

test('verify-english rejects letters of other scripts and accepts symbols', () => {
  // The letters under test are escaped, or this file would fail the gate it tests.
  const chinese = '\u4e2d\u6587'
  const delta = '\u0394'
  assert.deepEqual(nonLatinLetters('a.ts', `const a = "naïve → ≥ — ×"\n// ${chinese}\nconst ${delta} = 1\n`).map(v => `${String(v.line)} ${v.detail}`), [`2 non-English letters ${chinese}`, `3 non-English letters ${delta}`])
})

test('verify-release permits manifest-only bumps without syncing changelog or workflow versions', () => {
  const files = readReleaseFiles()
  assert.deepEqual(verifyRelease(files), [])
  const version = JSON.parse(files.packageJson).version as string
  const other = version === '0.0.1' ? '9.9.9' : '0.0.1'
  const manifest = { ...JSON.parse(files.packageJson), version: other }
  assert.deepEqual(verifyRelease({ ...files, packageJson: JSON.stringify(manifest) }), [])
  assert.deepEqual(verifyRelease({ ...files, changelog: '# Changelog\n\n## v0.0.1\n' }), [])
  const workflow = files.migrateYml.replace(`uses: ${ACTION_REPOSITORY}@main`, `uses: ${ACTION_REPOSITORY}@v1`)
  assert.deepEqual(verifyRelease({ ...files, migrateYml: workflow }), [])
  assert.deepEqual(verifyRelease({ ...files, migrateYml: '' }), ['migrate.yml must use the Action from this repository'])
})

test('verify-action requires a composite Action whose outputs name real step ids', () => {
  assert.deepEqual(verifyAction(), [])
  const docker = 'name: x\ndescription: y\nruns:\n  using: docker\n  image: docker://ghcr.io/owner/name:v1\n'
  assert.ok(verifyActionSource(docker).some(problem => problem.detail.includes('using')))
  const badOutput = ACTION_YML.replace('value: ${{ steps.run.outputs.status }}', 'value: ${{ steps.missing.outputs.status }}')
  assert.deepEqual(verifyActionSource(badOutput), [{ file: 'action.yml', detail: 'output status names step missing, which is not a step id' }])
  // A composite Action has no default shell, so a run step without one is invalid.
  const noShell = 'name: x\ndescription: y\nruns:\n  using: composite\n  steps:\n    - run: echo hi\n'
  assert.ok(verifyActionSource(noShell).some(problem => problem.detail.includes('shell')))
})

test('verify-release rejects upstream references and states the Action repository once', () => {
  assert.equal(ACTION_REPOSITORY, 'QZLin/dsh-migrate-bot')
  const files = readReleaseFiles()
  const upstream = files.migrateYml.replace(`uses: ${ACTION_REPOSITORY}@`, 'uses: royenheart/dsh-migrate-bot@')
  assert.deepEqual(verifyRelease({ ...files, migrateYml: upstream }), ['migrate.yml must use the Action from this repository'])
})

test('verify-release rejects an unpinned package manager and a stale pnpm importer', () => {
  const files = readReleaseFiles()
  const unpinned = { ...JSON.parse(files.packageJson), packageManager: 'pnpm@latest' }
  assert.deepEqual(verifyRelease({ ...files, packageJson: JSON.stringify(unpinned) }), ['package.json packageManager must pin an exact pnpm version'])
  const stale = files.pnpmLock.replace('specifier: ^7.8.5', 'specifier: ^0.0.1')
  assert.deepEqual(verifyRelease({ ...files, pnpmLock: stale }), ['pnpm-lock.yaml dependencies.semver says ^0.0.1, package.json says ^7.8.5'])
  assert.deepEqual(verifyRelease({ ...files, pnpmLock: 'importers: {}\n' }), ['pnpm-lock.yaml must contain a valid root importer'])
})

test('verify-workflows accepts the repository workflows and reusable jobs', () => {
  assert.deepEqual(verifyWorkflows(), [])
  assert.deepEqual(verifyWorkflowSource('on: push\njobs:\n  build:\n    steps:\n      - run: echo ok\n  reuse:\n    uses: owner/repo/.github/workflows/test.yml@v2\n', 'valid.yml'), [])
})

test('verify-workflows rejects duplicate YAML keys', () => {
  const source = 'on: push\njobs:\n  build:\n    steps:\n      - uses: actions/checkout@v4\n        with: {fetch-depth: 1}\n        with: {fetch-depth: 0}\n'
  assert.ok(verifyWorkflowSource(source, 'duplicate.yml').some(problem => problem.detail.includes('Map keys must be unique')))
})

test('verify-workflows rejects missing or conflicting execution steps', () => {
  assert.ok(verifyWorkflowSource('on: push\njobs:\n  build:\n    steps:\n      - with: {context: .}\n', 'missing.yml').length > 0)
  assert.ok(verifyWorkflowSource('on: push\njobs:\n  build:\n    steps:\n      - uses: actions/checkout@v4\n        run: echo wrong\n', 'both.yml').length > 0)
  assert.ok(verifyWorkflowSource('on: push\njobs: {}\n', 'empty.yml').length > 0)
})

test('verify-pure-core reads run-time imports and rejects one with side effects', () => {
  assert.deepEqual(runtimeImports("import type { A } from '../git/run.ts'\nimport { z } from 'zod'\nexport { b } from './b.ts'\nimport { readFileSync } from 'node:fs'\n"), ['zod', './b.ts', 'node:fs'])
  assert.deepEqual(checkModule('src/workflow/x.ts', "import { readFileSync } from 'node:fs'\nimport { git } from '../git/run.ts'\nimport { compareReleases } from '../domain/release.ts'\nimport { configSchema } from '../config/schema.ts'\n").map(v => v.detail), [
    'imports the package node:fs',
    'imports src/git/run.ts, which is not part of the pure core',
  ])
})
