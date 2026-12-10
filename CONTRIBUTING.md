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

## Pull requests

Open work as a draft. Do not mark a pull request ready, and do not merge it, until the merge gate below passes on that head commit.

Use `docs:` or `chore:` for documentation and tooling that do not change runtime behavior. Use `fix:` only when the commit repairs a defect. The `no-regression-test` label is not a way to skip a test for a code fix.

This repository does not add SPDX headers.

## Merge gate

Checks being green is not enough. Immediately before marking a pull request ready or merging it, on that exact head:

1. Unresolved Bugbot review threads are empty.
2. Open code-scanning alerts on that head are empty.

If either list is non-empty, stop. Do not mark the pull request ready and do not merge it until the findings are fixed or explicitly waived by a maintainer of the Trace-Fleet organization.

## Secrets

Do not commit `.env`, DSNs, tokens, or identity attributes. `packages/otel-spine` drops the keys assembled in `src/identity.js` before export. Report vulnerabilities through the [security policy](SECURITY.md), not in a public issue.
