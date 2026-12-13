---
kind: operations
description: Setting the Action up in a plugin repository: the workflow, the permissions, and the configuration file.
---

# Installing the Action

## The workflow

1. Use the direct Action workflow in [README](../../README.md#install), or copy [examples/workflow.yml](../../examples/workflow.yml) to `.github/workflows/dsh-migrate.yml`, set the cron, and pin the release as [releasing](release.md#what-a-consumer-pins) describes. The file chooses the triggers and calls the reusable workflow [`.github/workflows/migrate.yml`](../../.github/workflows/migrate.yml) of this repository with `secrets: inherit`.

   No secret is needed: a migration consults no model, and the workflow's own token is enough. The reusable workflow maps `GITHUB_TOKEN` and nothing else. The CLI reads its GitHub token only from the `GITHUB_TOKEN` environment variable; local runs that publish proposals must set it.
2. Choose a configuration source: set `config` to inline YAML in the workflow, or optionally copy [examples/dsh-migrate.yml](../../examples/dsh-migrate.yml) to `.github/dsh-migrate.yml`. Use `config_file` when a file is at another path. Every key is optional and listed in the [configuration reference](../reference/configuration.md); an unknown or renamed key fails the run with a message that names the replacement.
3. In Settings → Actions → General → Workflow permissions, enable **Allow GitHub Actions to create and approve pull requests**. Without it the workflow token pushes the proposal branch and then gets HTTP 403 when it opens the pull request.

The reusable workflow holds the concurrency group that keeps one writer of the state branch at a time, and runs one job, `bump`, on the schedule and on manual dispatch. The caller grants `contents: write` (the proposal branch and the state branch), `issues: write` and `pull-requests: write`. The reusable workflow takes `target` and `force` for a manual run, and `config_file` or `config` for the configuration source — and returns the Action's `status`, `target_tag`, `verified_tag` and `pull_request_url` as its outputs.

Both invocation styles accept `config`:

```yaml
with:
  config: |
    autoMerge: true
    hooks:
      afterBump:
        - node scripts/sync-metadata.mjs
        - pnpm install --lockfile-only --ignore-scripts --no-frozen-lockfile
```

`config_file` and nonempty `config` are mutually exclusive. Inline YAML uses the same schema and defaults as a file, and does not load or merge `.github/dsh-migrate.yml`. When both inputs are omitted or empty, the Action reads that default file if present and otherwise uses defaults. The separate `target` input overrides the configured target. Locally, `--config` supplies inline YAML and is mutually exclusive with `--config-file`.

The Action is a composite Action: on each run it installs Node and the pnpm version pinned by the Action's own `packageManager`, builds itself from the sources of the tag the workflow pins, and executes. The pnpm setup reads the Action's manifest, so a consumer may pin a different pnpm version. No container runtime and no published image are involved, so a self-hosted runner needs only Node, git, bash and network access to the npm registry.

The first scheduled run bumps to the target release. When a later run skips a release, and what `force` changes, is in [starting a migration](../design/workflow.md#6-starting-a-migration).

## The proposal

The migration publishes the [proposal](../design/workflow.md#5-what-a-consumer-sees). Issues may be disabled in the consumer repository; the pull request then carries the migration record. A successful Actions run can report failed checks by publishing a **draft** pull request. Read the check results and the workflow's `status` output before treating a run as verified. Merge a draft once its failure is fixed, or close it and wait for the next release.

To delegate merging to the Action, set `autoMerge: true` in the selected configuration. The default is `false`; no extra merge job or token is needed. The repository must allow merge commits and permit the workflow token to merge under its branch rules. A blocked attempt leaves the PR open with a reason in the step summary; a later dispatch or scheduled run tries again. The [workflow design](../design/workflow.md#5-what-a-consumer-sees) defines which proposals qualify.

Repository hooks can replace workflow steps that prepare metadata or lockfiles. For example:

```yaml
hooks:
  afterBump:
    - node scripts/sync-metadata.mjs
    - pnpm install --lockfile-only --ignore-scripts --no-frozen-lockfile
```

The hook commands run before verification and their file changes become part of the proposal. Use script files for longer commands. All phases and defaults are in the [configuration reference](../reference/configuration.md); their execution contract is in the [workflow design](../design/workflow.md#5-what-a-consumer-sees).

Remove consumer workflow steps that merge the proposal. Complete any lockfile or metadata changes before verification; appending a commit after the Action finishes changes the verified head. A PR written with `GITHUB_TOKEN` normally does not trigger another `pull_request` workflow, so required checks that depend on that event may leave automatic merging blocked.

Do not add commits to the branch while the proposal is open: a newer release takes the proposal over with a force-push, and a proposal that carries commits a maintainer made is left alone until it is merged or closed.

## The state branch

The Action writes `dsh-migrate/state` in the consumer repository: one event log per migration and `badge.json`. Leave the branch unmerged; nothing reads it but the Action and the badge.

## A copy of the reusable workflow

When calling the Action directly, set runner variables on the Action step. A variable the reusable workflow does not map — a proxy, a registry mirror, a `DSH_MIGRATE_HOME` of your own — reaches the Action only through a copy of the reusable workflow in the plugin repository:

1. Copy `.github/workflows/migrate.yml` of the release you would pin to `.github/workflows/dsh-migrate-jobs.yml`, and set each variable in its top-level `env`. For the major tag, that is the release it points to now: the `vX.Y.Z` tag that `git ls-remote --tags https://github.com/QZLin/dsh-migrate-bot` lists with the major tag's commit, never a release candidate.
2. In the workflow of step 1 above, call `./.github/workflows/dsh-migrate-jobs.yml` instead, still with `secrets: inherit`. The copy runs the release its `uses:` line names, so leave the job as copied.
3. A major tag moving on no longer upgrades the Action: an upgrade is a new copy of the new release's `migrate.yml`, with the variables set again.

## Design decisions

- **Inline YAML and a file are alternative configuration sources** (*decided*). Why: a consumer can keep small configurations in its workflow or reuse a separate file without a second set of configuration keys. Constraint: both sources use the same schema; explicit inputs are mutually exclusive; inline YAML never merges a discovered file; the target input still overrides the selected configuration. Revisit when: consumers need explicit layered configuration.
