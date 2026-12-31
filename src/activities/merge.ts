import { z } from 'zod'
import { GitHubError, slugOf, type GitHubClient, type Repository } from '../github/client.ts'
import type { MigrationEvent, Proposal } from '../workflow/model.ts'

/** One merge attempt per run; GitHub enforces rules and atomically checks the head SHA. */
export async function mergeProposal(
  github: GitHubClient,
  repository: Repository,
  proposal: Proposal,
  failed: boolean,
  defaultBranch: string,
  mergeMethod: 'rebase' | 'merge' | 'squash',
): Promise<MigrationEvent> {
  const deferred = (detail: string): MigrationEvent => ({ type: 'merge.deferred', detail })
  if (failed || proposal.draft) return deferred('The proposal has failing checks or is a draft; merge it after repairing and verifying it.')
  const path = `/repos/${slugOf(repository)}/pulls/${String(proposal.pullRequest.number)}`
  const pull = await github.rest('GET', path, z.object({
    state: z.enum(['open', 'closed']),
    merged: z.boolean(),
    draft: z.boolean(),
    base: z.object({ ref: z.string() }),
    head: z.object({ sha: z.string() }),
  }))
  if (pull.base.ref !== defaultBranch) return deferred('The proposal base changed; automatic merging requires the default branch.')
  if (pull.head.sha !== proposal.headSha) return deferred('The proposal head changed after verification; verify the new content before merging it.')
  // An interrupted run may have merged the PR before persisting its event.
  if (pull.state === 'closed') return { type: 'pull-request.closed', number: proposal.pullRequest.number, merged: pull.merged }
  if (pull.draft) return deferred('The pull request is now a draft; automatic merging is left to the maintainer.')
  try {
    const result = await github.rest('PUT', `${path}/merge`, z.object({ merged: z.boolean(), message: z.string() }), {
      sha: proposal.headSha,
      merge_method: mergeMethod,
    })
    return result.merged
      ? { type: 'pull-request.closed', number: proposal.pullRequest.number, merged: true }
      : deferred(result.message)
  } catch (error) {
    if (error instanceof GitHubError && [403, 405, 409].includes(error.status)) {
      return deferred(`${error.message}; the proposal stays open. A later run retries, or a maintainer can merge it.`)
    }
    throw error
  }
}
