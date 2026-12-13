import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { snapshotTree } from '../git/worktree.ts'
import { redactSecrets } from '../render/redact.ts'
import { withoutSecrets } from '../secrets.ts'
import type { MigrateConfig } from '../config/schema.ts'
import type { Release } from '../workflow/model.ts'

type Hook = keyof MigrateConfig['hooks']

interface HookDeps {
  workdir: string
  config: MigrateConfig
  release: Release
  runDir: string
  env?: NodeJS.ProcessEnv | undefined
  secrets?: readonly string[] | undefined
  checkStatus?: 'pass' | 'fail' | 'skipped'
  log?: ((message: string) => void) | undefined
}

/** Hooks run once per repository and phase; they never receive the Action's credentials. */
export function runHooks(phase: Hook, deps: HookDeps): void {
  const commands = deps.config.hooks[phase]
  if (commands.length === 0) return
  const tree = phase === 'afterChecks' ? snapshotTree(deps.workdir) : undefined
  const env = {
    ...withoutSecrets(deps.env ?? process.env),
    DSH_MIGRATE_TARGET_VERSION: deps.release.version,
    DSH_MIGRATE_TARGET_TAG: deps.release.tag,
    DSH_MIGRATE_HOOK: phase,
    ...(deps.checkStatus === undefined ? {} : { DSH_MIGRATE_CHECK_STATUS: deps.checkStatus }),
  }
  const logs: string[] = []
  const dir = join(deps.runDir, 'hooks')
  mkdirSync(dir, { recursive: true })
  for (const command of commands) {
    deps.log?.(`hook ${phase}: ${redactSecrets(command, deps.secrets ?? [])}`)
    const result = spawnSync(command, { cwd: deps.workdir, shell: true, encoding: 'utf8', env, timeout: deps.config.timeouts.commandMs, killSignal: 'SIGKILL' })
    const output = redactSecrets(`${result.stdout ?? ''}${result.stderr ?? ''}`, deps.secrets ?? [])
    logs.push(`$ ${redactSecrets(command, deps.secrets ?? [])}\n${output}`)
    writeFileSync(join(dir, `${phase}.log`), logs.join('\n'))
    if (result.status !== 0) {
      const detail = result.error?.message ?? `exit ${String(result.status)}`
      throw new Error(redactSecrets(`hook ${phase} failed (${detail}): ${output.slice(-2000)}`, deps.secrets ?? []))
    }
  }
  if (tree !== undefined && snapshotTree(deps.workdir) !== tree) {
    throw new Error('hook afterChecks changed proposal files after verification; move those commands to afterBump or beforeChecks')
  }
}
