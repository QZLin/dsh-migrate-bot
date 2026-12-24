---
kind: operations
description: How a release of the Action is cut and how consumers receive it.
---

# Releasing

The sole release version is in [package.json](../../package.json). Change that version directly, or use [Commitizen](https://commitizen-tools.github.io/commitizen/) with the npm version provider configured in [`.cz.toml`](../../.cz.toml). Neither procedure requires updating [CHANGELOG.md](../../CHANGELOG.md) or [the reusable workflow](../../.github/workflows/migrate.yml). The repository uses the pnpm version pinned by `packageManager` in the manifest, with [pnpm-lock.yaml](../../pnpm-lock.yaml) for reproducible installs. That lockfile stores dependency resolutions, not the Action's version, so a version-only bump leaves it unchanged.

```sh
pipx install commitizen
pnpm run commit        # write a commit in the project's format
pnpm run bump          # bump only the manifest version and create its tag
git push origin HEAD
git push origin "v$(node -p "require('./package.json').version")"
```

The tag needs its own push: Commitizen creates lightweight tags, which `git push --follow-tags` does not push. When editing the manifest directly, commit it and create the matching `vX.Y.Z` tag before pushing. A pushed tag runs [the release workflow](../../.github/workflows/release.yml): it moves the major tag (`v3.1.0` moves `v3`) and opens a GitHub Release with generated release notes. To move a major tag back, run the release workflow by hand with the tag to point it at.

## What a consumer pins

A consumer's workflow calls `QZLin/dsh-migrate-bot/.github/workflows/migrate.yml@v3`: the major tag, which moves to every release of that major version, so a breaking change needs a new major version. The major tag exists from the first final release of its version; until then, and to try a release candidate, a consumer pins the candidate's exact tag (`@v3.0.0-rc.1`), which never moves. Releases before 1.0.0 have no reusable workflow.

The reusable workflow runs the Action from `main`, independent of the manifest version and the workflow's tag. For reproducible Action sources, use the composite Action directly as `QZLin/dsh-migrate-bot@vX.Y.Z`; pinning only the reusable workflow does not pin its Action implementation.

The `v2` major tag still points at the last container release, so a consumer that cannot install Node on its runner can pin it; `v3` and later are composite Actions.

## A release candidate

A release candidate is tried on a few consumers before the major tag moves to it:

```sh
cz bump --prerelease rc --prerelease-offset 1   # 3.0.0-rc.1, then rc.2, …
git push origin HEAD
git push origin "v$(node -p "require('./package.json').version")"
```

A pushed `vX.Y.Z-rc.N` tag opens a GitHub prerelease and moves no major tag. Test the candidate by pinning the composite Action directly to that tag. The final release is bumped from the last candidate with `pnpm run bump`.

The `release` gate of `pnpm run gates` validates the manifest version, checks that `packageManager` pins pnpm and the root lockfile importer matches the manifest's dependency specifiers, and rejects reusable workflow references to another repository. Changelog versions and workflow references are not compared with the manifest version. Changelog structure remains checked independently.

The `workflows` gate parses every Actions workflow as YAML and validates each job's executable steps or reusable workflow; the `action` gate requires `action.yml` to be a valid composite Action whose outputs name real step ids. Duplicate mapping keys, steps without `uses` or `run`, a run step without a `shell`, and a `using: docker` manifest all fail before a push.

## Design decisions

- **The Action is a composite Action, not a container image** (*decided*). Why: a consumer needs no container runtime, and the Action is built from the tag its workflow pins, so the published code and the referenced code cannot drift apart. Constraint: `action.yml` declares `using: composite`; it installs Node and pnpm on the runner and builds the TypeScript from the tag's own sources; no image, `Dockerfile` or registry package is published. Revisit when: a consumer needs a prebuilt runtime the runner cannot assemble, such as an image pinned for a slow or offline network.

- **Release artifacts and consumer references belong to the independent DSH Plugin Bump Bot repository** (*decided*). Why: the release workflow runs in `QZLin/dsh-migrate-bot`, so consumers reference the repository that publishes the Action. Constraint: consumer GitHub references use `QZLin/dsh-migrate-bot`; only the manifest declares the release version. Revisit when: the publication owner changes.

- **pnpm is the repository package manager, pinned in the manifest** (*decided*). Why: one package manager and a frozen lockfile make local installs, CI and the Action's own build reproducible. Constraint: the Action is installed, built and tested with pnpm; the root npm lockfile is absent. Consumer checks retain npm's `--before` release cutoff and npm prerelease resolution rules, which the [checks design](../design/checks.md#the-checks) owns; changing the repository toolchain does not change those results. Revisit when: the consumer install policy itself changes.
