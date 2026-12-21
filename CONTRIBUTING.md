# Contributing

## Setup

Install [mise](https://mise.jdx.dev/), then from the repository root:

```sh
mise install
pnpm install
pnpm test
pnpm smoke
pnpm replay
```

`mise.toml` pins Node 26.15.0 and pnpm 12.29.0. `package.json` requires Node `>=26.15.0`. Copy `.env.example` to `.env` only on your machine. `pnpm smoke` reads it, and a variable already set in the shell wins. mise does not load `.env`. `.env` is gitignored. With no `SENTRY_DSN`, Sentry stays disabled.

## Pull requests

Open work as a draft. Do not mark a pull request ready, and do not merge it, until the merge gate below passes on that head commit.

Use `docs:` or `chore:` for documentation and tooling that do not change runtime behavior. Use `fix:` only when the commit repairs a defect. The `no-regression-test` label is not a way to skip a test for a code fix.

This repository does not add SPDX headers.

## Claude Code hooks

The repository does not turn on Claude Code hooks for you. Two optional hooks print `brain/index.md` when a session starts and rebuild it after an edit under `brain/`. Read `.claude/hooks/inject-brain.sh` and `.claude/hooks/auto-index-brain.sh` before you turn them on.

To load the hooks for one session, run:

```sh
claude --settings .claude/hooks/settings.local.example.json
```

To load them in every session in this checkout, copy the example. `-n` keeps a file you already have:

```sh
cp -n .claude/hooks/settings.local.example.json .claude/settings.local.json
```

Git ignores the copy, so repeat this step in each worktree. `repo-sec-check` scans files that Git ignores, so it reports CFG067 in a checkout that has the copy. Scan a clean checkout instead.

Without the hooks, read `brain/index.md` first, and update it by hand when you add, rename, or delete a brain file.

## Documentation

`docs/wiki/` holds the pages for the [GitHub Wiki](https://github.com/Trace-Fleet/tracefleet/wiki). `Quick-Start.md` and `Help.md` there are copies of [docs/quick-start.md](docs/quick-start.md) and [docs/help.md](docs/help.md) with wiki links. Change both copies in the same pull request.

## CI checks

Pull requests against `main` run these GitHub Actions workflows:

| Workflow | What it checks |
| --- | --- |
| [`.github/workflows/test.yml`](.github/workflows/test.yml) | `@tracefleet/otel-spine` tests plus a few repository Node checks (not the full root `pnpm test`) |
| [`.github/workflows/comments.yml`](.github/workflows/comments.yml) | No workaround-style comments |
| [`.github/workflows/shellcheck.yml`](.github/workflows/shellcheck.yml) | Shell scripts |
| [`.github/workflows/regression-test.yml`](.github/workflows/regression-test.yml) | `fix:` commits include a regression test (or `no-regression-test`) |
| [`.github/workflows/dependency-review.yml`](.github/workflows/dependency-review.yml) | Dependency review on the PR diff |
| [`.github/workflows/codeql.yml`](.github/workflows/codeql.yml) | CodeQL (also on push to `main` and weekly) |
| [`.github/workflows/semgrep.yml`](.github/workflows/semgrep.yml) | Semgrep Community Edition on every pull request (including Dependabot), push to `main`/`master`, and daily. Pull requests baseline against the merge base so only new findings fail; pushes and schedule scan the full tree. |
| [`.github/workflows/workflow-lint.yml`](.github/workflows/workflow-lint.yml) | actionlint and zizmor on every PR and push to `main` (also weekly) |

Every `github/codeql-action/*` step in a workflow must use the same full commit SHA. A mixed init/analyze pin fails Analyze with a version mismatch. Dependabot groups those updates under `codeql-action` in [`.github/dependabot.yml`](.github/dependabot.yml) so they arrive in one PR.

`workflow-lint` pins third-party actions to full commit SHAs, runs zizmor offline, uploads SARIF to code scanning, then re-runs zizmor in plain mode so the job fails on findings. SARIF upload is skipped on `push` events where `github.actor` is `dependabot[bot]` (read-only token); the fail-on-findings step still runs. Run the same gate locally when you edit workflows: `actionlint` and `zizmor --offline .github`.

`repo-sec-check --strict` runs outside CI. Its result on `main` is 0 findings. The [local scan baseline](SECURITY.md#local-scan-baseline) lists the two scoped suppressions and the reason for each.

## Dependency updates

Version updates come from [GitHub Dependabot](https://docs.github.com/en/code-security/dependabot/dependabot-version-updates), configured in [`.github/dependabot.yml`](.github/dependabot.yml). It covers npm packages and GitHub Actions.

- Cooldown: Dependabot does not propose a version until it is 7 days old. For npm, this matches `minimumReleaseAge: 10080` in [`pnpm-workspace.yaml`](pnpm-workspace.yaml). Semgrep and zizmor fail a shorter Dependabot cooldown.
- Schedule: Dependabot checks each ecosystem weekly and keeps at most 5 version-update PRs open for each.
- Groups: npm minor and patch updates share the `npm-non-major` PR. GitHub Actions minor and patch updates share the `github-actions-non-major` PR. Every `github/codeql-action/*` step is in the `codeql-action` group for all update types, so init and analyze move together.
- Majors: each major update gets its own PR, except in the `codeql-action` group.
- Pins: GitHub Actions stay pinned to full commit SHAs with a `# vX.Y.Z` comment on the same line. Dependabot updates both.
- Labels: Dependabot PRs get the `dependencies` label. GitHub Actions PRs also get `github_actions`.
- Automerge is off. Every update PR goes through review and the [merge gate](#merge-gate).
- Security: Dependabot security alerts are a separate repository setting. The cooldown does not delay security updates.

Dependabot does not update these pins. Bump them by hand:

- `node`, `pnpm`, and `github:poteto/noodle` in [`mise.toml`](mise.toml). Change the Node and pnpm versions in [`package.json`](package.json) and [`test.yml`](.github/workflows/test.yml) in the same PR.
- The `semgrep/semgrep` container digest in [`semgrep.yml`](.github/workflows/semgrep.yml).
- The actionlint and zizmor versions in [`workflow-lint.yml`](.github/workflows/workflow-lint.yml).

## Merge gate

Checks being green is not enough. Immediately before marking a pull request ready or merging it, on that exact head:

1. Unresolved Bugbot review threads are empty.
2. Open code-scanning alerts on that head are empty.

If either list is non-empty, stop. Do not mark the pull request ready and do not merge it until the findings are fixed or explicitly waived by a maintainer of the Trace-Fleet organization.

## Secrets

Do not commit `.env`, DSNs, tokens, or identity attributes. `packages/otel-spine` drops the keys assembled in `src/identity.js` before export. Report vulnerabilities through the [security policy](SECURITY.md), not in a public issue.
