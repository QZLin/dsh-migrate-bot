/**
 * Run every repository gate and report one summary.
 *
 *   pnpm run gates
 *
 * Each gate is a pure function over the working tree, so they run in-process and
 * the exit status is the only signal CI needs. Gates are cheap and independent
 * of the build's output, which is why they are a separate command from `test`:
 * a documentation defect fails here in seconds rather than after a full build.
 */

import { verifyChangelog } from './verify-changelog.ts'
import { verifyEnglish } from './verify-english.ts'
import { verifyPureCore } from './verify-pure-core.ts'
import { readReleaseFiles, verifyRelease } from './verify-release.ts'
import { verifyAction, verifyWorkflows } from './verify-workflows.ts'

/** What one gate reported. */
interface GateResult {
  name: string
  ok: boolean
  detail: string
}

/** A gate whose result is a list of problems. */
function listed(name: string, passed: string, problems: string[]): GateResult {
  return { name, ok: problems.length === 0, detail: problems.length === 0 ? passed : problems.join('; ') }
}

/**
 * Run the repository gates.
 * @returns one result per gate.
 */
export function runGates(): GateResult[] {
  const changelog = verifyChangelog()
  return [
    {
      name: 'changelog',
      ok: changelog.violations.length === 0,
      detail:
        changelog.violations.length === 0
          ? `one header, ${String(changelog.releases)} release section(s)`
          : changelog.violations.map(v => v.detail).join('; '),
    },
    listed('english', 'every tracked text file is English', verifyEnglish().map(v => `${v.file}:${String(v.line)} ${v.detail}`)),
    listed('workflows', 'all workflow YAML and steps are valid', verifyWorkflows().map(v => `${v.file}: ${v.detail}`)),
    listed('action', 'the Action manifest is a valid composite Action', verifyAction().map(v => `${v.file}: ${v.detail}`)),
    listed('release', 'manifest version, package manager and lockfile are valid', verifyRelease(readReleaseFiles())),
    listed('pure-core', 'src/workflow and src/domain import nothing with side effects', verifyPureCore().map(v => `${v.file} ${v.detail}`)),
  ]
}

if (import.meta.filename === process.argv[1]) {
  const results = runGates()
  for (const result of results) {
    console.log(`${result.ok ? 'ok  ' : 'FAIL'}  ${result.name}: ${result.detail}`)
  }
  const failed = results.filter(result => !result.ok)
  if (failed.length > 0) {
    console.error(`run-gates: ${String(failed.length)} of ${String(results.length)} gate(s) failed.`)
    process.exit(1)
  }
  console.log(`run-gates: all ${String(results.length)} gate(s) passed.`)
}
