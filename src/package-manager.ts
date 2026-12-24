import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type PackageManager = 'pnpm' | 'npm' | 'yarn'
export function packageManager(root: string): PackageManager {
  for (let dir = root; ; dir = dirname(dir)) {
    const path = join(dir, 'package.json')
    if (existsSync(path)) {
      const pkg = JSON.parse(readFileSync(path, 'utf8')) as { packageManager?: string }
      if (pkg.packageManager !== undefined) {
        const name = pkg.packageManager.split('@')[0]
        if (name === 'pnpm' || name === 'npm' || name === 'yarn') return name
        throw new Error(`Unsupported packageManager: ${pkg.packageManager}`)
      }
    }
    if (existsSync(join(dir, 'pnpm-lock.yaml'))) return 'pnpm'
    if (existsSync(join(dir, 'yarn.lock'))) return 'yarn'
    if (existsSync(join(dir, 'package-lock.json'))) return 'npm'
    if (dirname(dir) === dir) return 'npm'
  }
}

/** Restore exact bytes, including removal of files created by a failed install. */
export function snapshotPackageFiles(root: string): () => void {
  const files = ['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock']
  const paths = files.map(file => join(root, file))
  // Workspace installs may update the shared lock at the repository root.
  for (let dir = root; dirname(dir) !== dir && !existsSync(join(dir, '.git')); ) {
    dir = dirname(dir)
    for (const file of files.slice(1)) {
      if (existsSync(join(dir, file))) paths.push(join(dir, file))
    }
    if (existsSync(join(dir, '.git'))) break
  }
  const snapshots = paths.map(path => {
    return { path, bytes: existsSync(path) ? readFileSync(path) : undefined }
  })
  return () => { for (const { path, bytes } of snapshots) {
    if (bytes === undefined) rmSync(path, { force: true })
    else writeFileSync(path, bytes)
  } }
}

export function refreshLockfile(root: string): void {
  const manager = packageManager(root)
  const command = manager === 'yarn' ? 'yarn install --mode=update-lockfile' : `${manager} install --package-lock-only`
  const actual = manager === 'pnpm' ? 'pnpm install --lockfile-only --no-frozen-lockfile' : command
  const restore = snapshotPackageFiles(root)
  let detail = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    restore()
    const result = spawnSync(actual, { cwd: root, shell: true, encoding: 'utf8', timeout: 120_000 })
    if (result.status === 0) return
    detail = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error?.message ?? ''}`
    if (attempt < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 1000)
  }
  restore()
  throw new Error(`Lockfile update failed after 3 attempts: ${detail}`)
}
