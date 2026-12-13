import { CheckRunner, type CheckDeps } from './checks.ts'
import { runHooks } from './hooks.ts'
import { inline } from '../render/text.ts'
import type { CheckName, CheckResult, Release } from '../workflow/model.ts'

/**
 * Check a whole tree once, outside a migration: the `check` command runs this
 * on a working tree so a maintainer can see what the target release says about
 * it without starting a migration.
 *
 * Every check refuses; a tree on which every check was skipped is refused too,
 * because nothing verified it.
 */

export interface TreeCheckReport {
  ok: boolean
  results: CheckResult[]
  refusedBy?: CheckName | undefined
  release: Release
  detail: string
}

export async function checkTree(tree: string, release: Release, deps: Omit<CheckDeps, 'workdir'>): Promise<TreeCheckReport> {
  const runner = new CheckRunner({ ...deps, workdir: tree })
  const { boot, web } = deps.config.checks
  const order: CheckName[] = ['mechanical', ...(boot.enabled ? ['boot' as const] : []), ...(web.enabled ? ['web' as const] : [])]
  const results: CheckResult[] = []
  const hookDeps = { ...deps, workdir: tree, release }
  try {
    runHooks('beforeChecks', hookDeps)
    for (const check of order) {
      const result = await runner.run({ activity: 'check', check, release: 'target' }, release)
      results.push(result)
      if (result.outcome === 'fail') break
    }
    const failed = results.find(result => result.outcome === 'fail')
    const skipped = results.every(result => result.outcome === 'skipped')
    runHooks('afterChecks', { ...hookDeps, checkStatus: failed !== undefined ? 'fail' : skipped ? 'skipped' : 'pass' })
    if (failed !== undefined) return { ok: false, results, refusedBy: failed.check, release, detail: inline(`the ${failed.check} check failed: ${failed.fingerprint}`, 300) }
    if (skipped) return { ok: false, results, release, detail: 'every check was skipped, so nothing verified this tree' }
    return { ok: true, results, release, detail: results.map(result => `${result.check}: ${result.outcome}`).join(', ') }
  } catch (error) {
    return { ok: false, results, release, detail: error instanceof Error ? error.message : String(error) }
  }
}

/** One line per check, for a reply. */
export function renderTreeCheck(report: TreeCheckReport): string {
  return report.results.map(result => `- \`${result.check}\`: ${result.outcome}`).join('\n')
}
