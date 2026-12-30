import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import semver from 'semver'
import { newest, parseRelease, TAG_PREFIX } from '../domain/release.ts'
import type { Release } from '../workflow/model.ts'

/**
 * Resolve the target release.
 *
 * `latest` is the newest stable or release-candidate `dsh-v*` tag of the
 * harness repository by semver order. `latest-dev` includes all prereleases
 * and is available when a consumer wants to follow development releases.
 * Both are read with `git ls-remote`, which needs no token and shares no API
 * rate limit. Anything else must name one release.
 */

export const HARNESS_REPOSITORY_URL = 'https://github.com/deepseek-ai/deepseek-harness.git'

const run = promisify(execFile)

/** Tag names of a remote repository. */
export async function listRemoteTags(url: string): Promise<string[]> {
  const { stdout } = await run('git', ['ls-remote', '--tags', '--refs', url, `${TAG_PREFIX}*`], { timeout: 60_000 })
  return stdout.split('\n').map(line => line.split('refs/tags/')[1] ?? '').filter(tag => tag !== '')
}

function isStableRelease(release: Release): boolean {
  const prerelease = semver.prerelease(release.version)
  return prerelease === null || prerelease[0] === 'rc'
}

/**
 * @param requested - `latest`, `latest-dev`, a version, or a `dsh-v*` tag.
 * @param listTags - the tag lister, injectable for tests.
 */
export async function resolveTarget(requested: string, listTags: (url: string) => Promise<string[]> = listRemoteTags): Promise<Release> {
  if (requested !== 'latest' && requested !== 'latest-dev') {
    const release = parseRelease(requested)
    if (release === undefined) throw new Error(`target \`${requested}\` is not \`latest\`, \`latest-dev\`, a version, or a ${TAG_PREFIX}* tag`)
    return release
  }
  const releases = (await listTags(HARNESS_REPOSITORY_URL)).flatMap(tag => parseRelease(tag) ?? [])
  const candidates = requested === 'latest'
    ? releases.filter(isStableRelease)
    : releases
  const latest = newest(candidates)
  if (latest === undefined) {
    throw new Error(requested === 'latest'
      ? `no stable ${TAG_PREFIX}* tag in ${HARNESS_REPOSITORY_URL}`
      : `no ${TAG_PREFIX}* tag in ${HARNESS_REPOSITORY_URL}`)
  }
  return latest
}
