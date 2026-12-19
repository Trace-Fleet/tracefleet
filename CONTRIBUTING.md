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

`mise.toml` pins Node 26.14.0 and pnpm 12.26.0. `package.json` requires Node `>=26.14.0`. Copy `.env.example` to `.env` only on your machine. `pnpm smoke` reads it, and a variable already set in the shell wins. mise does not load `.env`. `.env` is gitignored. With no `SENTRY_DSN`, Sentry stays disabled.

## Pull requests

Open work as a draft. Do not mark a pull request ready, and do not merge it, until the merge gate below passes on that head commit.

Use `docs:` or `chore:` for documentation and tooling that do not change runtime behavior. Use `fix:` only when the commit repairs a defect. The `no-regression-test` label is not a way to skip a test for a code fix.

This repository does not add SPDX headers.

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
| [`.github/workflows/semgrep.yml`](.github/workflows/semgrep.yml) | Semgrep Community Edition on every pull request (including Dependabot and Renovate), push to `main`/`master`, and daily. Pull requests baseline against the merge base so only new findings fail; pushes and schedule scan the full tree. |
| [`.github/workflows/workflow-lint.yml`](.github/workflows/workflow-lint.yml) | actionlint and zizmor on every PR and push to `main` (also weekly) |

Every `github/codeql-action/*` step in a workflow must use the same full commit SHA. A mixed init/analyze pin fails Analyze with a version mismatch. Renovate groups those updates under `codeql-action` in [`renovate.json`](renovate.json) so they arrive in one PR.

`workflow-lint` pins third-party actions to full commit SHAs, runs zizmor offline, uploads SARIF to code scanning, then re-runs zizmor in plain mode so the job fails on findings. SARIF upload is skipped on `push` events where `github.actor` is `dependabot[bot]` (read-only token); the fail-on-findings step still runs. Run the same gate locally when you edit workflows: `actionlint` and `zizmor --offline .github`.

## Dependency updates

Version updates come from [Mend Renovate](https://docs.renovatebot.com/), configured in [`renovate.json`](renovate.json). Dependabot version updates are off: `.github/dependabot.yml` is removed.

- Cooldown: Renovate does not propose a release until it is 5 days old (`minimumReleaseAge`). If the newest release is younger than that, Renovate proposes the newest older release instead, when it is newer than the current version.
- Schedule: updates are proposed before 6am UTC on Mondays.
- pnpm sync: [`pnpm-workspace.yaml`](pnpm-workspace.yaml) sets `minimumReleaseAge: 10080` (7 days), and Semgrep requires that floor. `renovate.json` sets `minimumReleaseAgePackageManagerSync: true`, so npm updates wait 7 days to match pnpm while GitHub Actions and mise stay at 5 days. The `node and pnpm toolchain` group also waits 7 days, so its npm, mise, and GitHub Actions members clear the cooldown together.
- Groups: npm non-major updates (minor, patch, pin, digest) share one PR. `github:poteto/noodle` non-major updates in [`mise.toml`](mise.toml) get their own group. GitHub Actions non-major updates share one PR. The `node` and `pnpm` pins share one `node and pnpm toolchain` PR for all update types, so `mise.toml`, `package.json` `packageManager` and `engines`, and the Test workflow `node-version` move together. Every `github/codeql-action/*` step is in the `codeql-action` group for all update types, so init, analyze, and upload-sarif move together.
- Majors: major updates are kept out of those group PRs. Each normally gets its own PR, except where `config:recommended` groups a known monorepo, such as the Sentry packages.
- Labels: Renovate PRs get the `dependencies` label. GitHub Actions PRs also get `github_actions`.
- Automerge is off. Every update PR goes through review and the [merge gate](#merge-gate).
- Dependency Dashboard: Renovate keeps a Dependency Dashboard issue that lists detected dependencies and updates held back by the cooldown.
- Security: GitHub's Dependabot security alerts stay enabled. They are read-only alerts and open no PRs. Dependabot security-update PRs, if the repository keeps them enabled, are separate from `renovate.json`. Renovate does not govern them.

## Merge gate

Checks being green is not enough. Immediately before marking a pull request ready or merging it, on that exact head:

1. Unresolved Bugbot review threads are empty.
2. Open code-scanning alerts on that head are empty.

If either list is non-empty, stop. Do not mark the pull request ready and do not merge it until the findings are fixed or explicitly waived by a maintainer of the Trace-Fleet organization.

## Secrets

Do not commit `.env`, DSNs, tokens, or identity attributes. `packages/otel-spine` drops the keys assembled in `src/identity.js` before export. Report vulnerabilities through the [security policy](SECURITY.md), not in a public issue.
