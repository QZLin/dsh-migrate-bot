# Configuration

DSH Plugin Bump Bot reads its configuration from one of two mutually exclusive sources:

1. **Inline YAML** via the Action `config` input (or `--config` on the CLI).
2. **A YAML file** via the Action `config_file` input (or `--config-file` on the CLI). When neither is set, `.github/dsh-migrate.yml` in the plugin repository is loaded if it exists; otherwise all defaults apply.

All objects in the configuration schema are strict: unknown or removed keys fail validation rather than being ignored. You can validate a configuration locally with `node dist/src/cli.js print-config`.

## Keys

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `target` | `string` | `'latest'` | The dsh release to bump plugins to: `latest` (newest stable release), `latest-dev` (newest release including prereleases), a version such as `0.2.0-rc.2`, or a `dsh-v*` tag. |
| `bump.ownVersion` | `boolean` | `true` | Raise each plugin's own `version` by a patch during the dependency update. |
| `autoMerge` | `boolean` | `false` | Merge a passing, non-draft proposal at its verified head commit; repository rules still apply. |
| `mergeMethod` | `'rebase' \| 'merge' \| 'squash'` | `'squash'` | GitHub pull request merge method when automatic merging is enabled. |
| `proposal.issue` | `boolean` | `false` | Open or update a companion issue alongside the proposal pull request (requires repository Issues to be enabled and `issues: write` workflow permission). |
| `hooks.beforeBump` | `string[]` | `[]` | Repository-root shell commands run before changing versions (`bump` only). |
| `hooks.afterBump` | `string[]` | `[]` | Repository-root shell commands run after changing versions and before checks (`bump` only). |
| `hooks.beforeChecks` | `string[]` | `[]` | Repository-root shell commands run before the check pass (`bump` and `check`). |
| `hooks.afterChecks` | `string[]` | `[]` | Repository-root reporting commands run after the check pass, including after a failed check (`bump` and `check`). Changing proposal files is rejected. |
| `tests.commands` | `string[]` | *(unset)* | Non-empty list of shell commands that replace (not extend) the built-in mechanical checks; each command runs in every plugin's directory. |
| `checks.boot.enabled` | `boolean` | `true` | Run the boot check against the target dsh release. |
| `checks.boot.timeoutMs` | `integer >= 1000` | `180000` | Watchdog timeout for the boot check, in milliseconds. |
| `checks.web.enabled` | `boolean` | `true` | Run the web check against the target dsh release. |
| `checks.web.timeoutMs` | `integer >= 1000` | `120000` | Watchdog timeout for the web check, in milliseconds. |
| `timeouts.commandMs` | `integer >= 1000` | `1200000` | Watchdog timeout for one mechanical command or hook command, in milliseconds. |

## Target selection

- `latest` (default): resolves to the newest stable or release-candidate `dsh-v*` tag in `deepseek-ai/deepseek-harness` by semver order (alpha and beta prereleases are excluded; RC tags are treated as stable).
- `latest-dev`: resolves to the newest `dsh-v*` tag including prereleases (for example, `alpha`, `beta`, or `rc`).
- Explicit version or tag: pass a version such as `0.2.0-rc.2` or a full tag such as `dsh-v0.2.0-rc.2` to pin a specific release.

The Action `target` input (or CLI `--target`) overrides `target` in the configuration for that run.

## Repository hooks

Hooks run in the repository root with Action credentials stripped from the environment. Each hook command receives:

- `DSH_MIGRATE_TARGET_VERSION`: target semver version (for example `0.2.0`)
- `DSH_MIGRATE_TARGET_TAG`: target git tag (for example `dsh-v0.2.0`)
- `DSH_MIGRATE_HOOK`: current hook phase (`beforeBump`, `afterBump`, `beforeChecks`, or `afterChecks`)
- `DSH_MIGRATE_CHECK_STATUS`: `pass`, `fail`, or `skipped` (set in `afterChecks`)

Commands in a phase run sequentially and stop at the first failure. Any command in `afterChecks` that modifies tracked proposal files fails the run; move file-mutating steps to `afterBump` or `beforeChecks`.

## Automatic merging

When `autoMerge: true`:

- Only passing, non-draft proposals targeting the default branch are eligible.
- The merge request is sent to GitHub with the exact verified head commit SHA and the configured `mergeMethod` (`squash` by default).
- Repository branch protection and rulesets still apply. If GitHub blocks the merge (`403`, `405`, or `409`), the proposal stays open and a later run retries.

## Proposal pull request and optional issue

By default (`proposal.issue: false`), the bot opens or updates only the proposal pull request and embeds the full migration record in the pull request body. It does not read or write GitHub Issues.

When `proposal.issue: true` (and Issues are enabled on the repository), the bot also opens or updates a companion issue with the full migration record and links it from the pull request (`Closes #<number>`). Ensure the workflow grants `issues: write` permission when enabling this option.

## Action inputs

When running as a GitHub Action (`uses: QZLin/dsh-migrate-bot@v3`) or via the reusable workflow (`examples/workflow.yml`):

| Input | Default | Description |
| --- | --- | --- |
| `command` | `bump` | CLI command: `bump`, `check`, `status`, or `print-config`. |
| `workdir` | `.` | Plugin checkout path relative to the workspace. |
| `config_file` | `''` | Configuration file relative to `workdir`; mutually exclusive with `config`. |
| `config` | `''` | Inline YAML configuration; mutually exclusive with `config_file`. |
| `target` | `''` | Overrides `target` in the configuration (`latest`, `latest-dev`, version, or `dsh-v*` tag). |
| `force` | `'false'` | `bump` only: re-run against an already processed release (never while that release's proposal PR is open). |
| `skip_github` | `'false'` | `bump` only: skip all GitHub API calls and do not open a proposal. |
