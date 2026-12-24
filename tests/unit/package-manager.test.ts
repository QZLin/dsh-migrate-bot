import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageManager, snapshotPackageFiles } from '../../src/package-manager.ts'

test('packageManager takes priority over stale lockfiles and is inherited by plugins', () => {
  const root = mkdtempSync(join(tmpdir(), 'manager-'))
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ packageManager: 'pnpm@11.28.5' }))
    writeFileSync(join(root, 'package-lock.json'), '{}')
    const child = join(root, 'plugin')
    mkdirSync(child)
    writeFileSync(join(child, 'package.json'), '{}')
    assert.equal(packageManager(root), 'pnpm')
    assert.equal(packageManager(child), 'pnpm')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('recovery restores exact manifests and locks and removes new foreign locks', () => {
  const root = mkdtempSync(join(tmpdir(), 'recovery-'))
  try {
    writeFileSync(join(root, 'package.json'), '{"name":"original"}\r\n')
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'original\n')
    const restore = snapshotPackageFiles(root)
    writeFileSync(join(root, 'package.json'), '{}')
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'changed')
    writeFileSync(join(root, 'package-lock.json'), '{}')
    restore()
    assert.equal(readFileSync(join(root, 'package.json'), 'utf8'), '{"name":"original"}\r\n')
    assert.equal(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'), 'original\n')
    assert.equal(existsSync(join(root, 'package-lock.json')), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
