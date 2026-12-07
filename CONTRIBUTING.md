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

`mise.toml` pins Node 26.14.0 and pnpm 12.26.0. `package.json` requires Node `>=26.14.0`. Copy `.env.example` to `.env` only on your machine. `.env` is gitignored. With no `SENTRY_DSN`, Sentry stays disabled.

`pnpm test` runs each package test, `tools/check-comments.test.js`, the brain-index hook test, the backlog adapter test, and `ops/bin/xdg-open.test.js`.

## Pull requests

Open work as a draft. Do not mark a pull request ready, and do not merge it, until the merge gate below passes on that head commit.

Use `docs:` or `chore:` for documentation and tooling that do not change runtime behavior. Use `fix:` only when the commit repairs a defect. A `fix` commit must include a regression test in the same pull request. The check is `.github/scripts/check-regression-test.sh`. A subject matches `fix` when it matches `^fix(\([^)]+\))?!?:`. The test path must be under `test/`, `tests/`, or `__tests__/`, or be named `*.test.*`, `*.spec.*`, or `.agents/skills/*/scripts/prove.sh`. A documentation-only or otherwise untestable fix uses the `no-regression-test` label instead of a test file. That label is not a way to skip a test for a code fix.

## CI

On pull requests to `main`:

| Workflow | What it checks |
| --- | --- |
| `.github/workflows/test.yml` | `@tracefleet/otel-spine` tests, and the docs file check |
| `.github/workflows/comments.yml` | `node tools/check-comments.js` |
| `.github/workflows/regression-test.yml` | `fix` commits include a regression test, unless the PR has `no-regression-test` |
| `.github/workflows/codeql.yml` | CodeQL for `javascript-typescript` and `actions`, query suite `security-extended` |

The comment check fails first-party code under `apps`, `packages`, `tools`, `adapters`, `.claude/hooks`, and `ops` when it finds a comment. The error names the fix:

- `Comment found: encode this as a lint rule, a test, a type, or a clearer name; delete workarounds instead of explaining them.`
- `Commented-out code: delete it. An old workaround left in a comment tells the next agent to repeat it.`
- `Directive needs a reason that names the constraint; delete it and fix the warning otherwise.`

A license line in the first 20 lines that matches `copyright`, `SPDX-License-Identifier`, or `licensed under` is not reported. This repository does not add SPDX headers. Putting them on every source file is a separate change, and a header past line 20 fails the comment check.

## Merge gate

Checks being green is not enough. Immediately before marking a pull request ready or merging it, on that exact head:

1. Unresolved Bugbot review threads are empty.
2. Open code-scanning alerts on that head are empty.

If either list is non-empty, stop. Do not mark the pull request ready and do not merge it until the findings are fixed or explicitly waived by a maintainer of the Trace-Fleet organization.

## Secrets

Do not commit `.env`, DSNs, tokens, or identity attributes. `packages/otel-spine` drops the keys assembled in `src/identity.js` before export. Report vulnerabilities through the [security policy](SECURITY.md), not in a public issue.
