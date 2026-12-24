/**
 * Gate: the manifest is the sole release version source.
 *
 * Changelog history and reusable workflow references are independent of bumps.
 * The composite Action carries no version of its own because a consumer pins the
 * tag, so no manifest outside `package.json` states one. The pnpm lockfile
 * stores dependency resolutions rather than the version, so its root importer is
 * checked against the manifest's dependency specifiers instead.
 */

import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import semver from 'semver'
import { readText, REPO_ROOT } from './repo.ts'

export const ACTION_REPOSITORY = 'QZLin/dsh-migrate-bot'

export interface ReleaseFiles {
  packageJson: string
  pnpmLock: string
  actionYml: string
  migrateYml: string
  changelog: string
}

export function readReleaseFiles(): ReleaseFiles {
  const read = (name: string): string => readText(join(REPO_ROOT, name))
  return { packageJson: read('package.json'), pnpmLock: read('pnpm-lock.yaml'), actionYml: read('action.yml'), migrateYml: read('.github/workflows/migrate.yml'), changelog: read('CHANGELOG.md') }
}

const manifestSchema = z.object({
  version: z.string(),
  packageManager: z.string().optional(),
  dependencies: z.record(z.string(), z.string()).default({}),
  devDependencies: z.record(z.string(), z.string()).default({}),
  optionalDependencies: z.record(z.string(), z.string()).default({}),
})

const lockedDependencies = z.record(z.string(), z.object({ specifier: z.string() })).default({})
const lockSchema = z.object({
  importers: z.object({
    '.': z.object({
      dependencies: lockedDependencies,
      devDependencies: lockedDependencies,
      optionalDependencies: lockedDependencies,
    }),
  }),
})

/** Version statements and root dependency specifiers that differ from their source. */
export function verifyRelease(files: ReleaseFiles): string[] {
  const manifest = manifestSchema.parse(JSON.parse(files.packageJson))
  const version = manifest.version
  const problems: string[] = []
  if (semver.valid(version) === null || version.startsWith('v')) problems.push('package.json version must be a semantic version')
  if (!files.migrateYml.includes(`uses: ${ACTION_REPOSITORY}@`)) problems.push('migrate.yml must use the Action from this repository')
  if (manifest.packageManager === undefined || !/^pnpm@\d+\.\d+\.\d+$/.test(manifest.packageManager)) {
    problems.push('package.json packageManager must pin an exact pnpm version')
  }
  try {
    const lock = lockSchema.parse(parseYaml(files.pnpmLock)).importers['.']
    for (const block of ['dependencies', 'devDependencies', 'optionalDependencies'] as const) {
      const names = new Set([...Object.keys(manifest[block]), ...Object.keys(lock[block])])
      for (const name of [...names].sort()) {
        const declared = manifest[block][name]
        const locked = lock[block][name]?.specifier
        if (locked !== declared) {
          problems.push(`pnpm-lock.yaml ${block}.${name} says ${locked ?? 'nothing'}, package.json says ${declared ?? 'nothing'}`)
        }
      }
    }
  } catch {
    problems.push('pnpm-lock.yaml must contain a valid root importer')
  }
  return problems
}
