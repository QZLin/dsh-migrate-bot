---
kind: reference
description: Every consumer configuration key with its type, default and meaning.
---

# Configuration reference

A consumer supplies configuration through inline YAML or a file, as [installation](../operations/install.md#the-workflow) describes. Every key is optional, and an unknown key is an error. This page is generated from `src/config/schema.ts` by `scripts/references.ts`; edit the source, not this page.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `target` | string | `latest` | The dsh release to bump the plugins to: `latest`, a version such as `0.2.0-rc.2`, or a `dsh-v*` tag. |
| `bump.ownVersion` | boolean | `true` | Raise each plugin's own `version` by a patch during the dependency update. |
| `autoMerge` | boolean | `false` | Merge a passing, non-draft proposal at its recorded head commit; repository rules still apply. |
| `hooks.beforeBump` | list of string | `[]` | Repository-root commands before changing versions; bump only. |
| `hooks.afterBump` | list of string | `[]` | Repository-root commands after changing versions and before checks; bump only. |
| `hooks.beforeChecks` | list of string | `[]` | Repository-root commands before the check pass; bump and check. |
| `hooks.afterChecks` | list of string | `[]` | Repository-root reporting commands after the check pass, including a failed check; changing proposal files is rejected. |
| `tests.commands` | list of string | — | Shell commands that replace the built-in mechanical checks; they run in each plugin's directory. |
| `checks.boot.enabled` | boolean | `true` | Run the boot check. |
| `checks.boot.timeoutMs` | integer | `180000` | Watchdog for one boot check, in milliseconds. |
| `checks.web.enabled` | boolean | `true` | Run the web check. |
| `checks.web.timeoutMs` | integer | `120000` | Watchdog for one web check, in milliseconds. |
| `timeouts.commandMs` | integer | `1200000` | Watchdog for one mechanical command. |
