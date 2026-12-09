# @tracefleet/alias-sync

Report-only comparison of the repo's master alias list against the live shell aliases on il00k (Omarchy).

## Contract

- The source of truth is `aliases.master` in this directory (seeded from il00k's interactive bash aliases).
- `alias-sync diff` compares that file only against the current machine's live interactive bash aliases (`bash -ic 'alias'`). The intended target is il00k.
- It is report-only: it prints missing, extra, and changed aliases and never writes to rc files.
- Exit codes: `0` in sync, `1` drift, `2` usage or I/O error. A missing or unreadable `--master` or `--live` file is an I/O error, not drift.

## Commands

```
alias-sync hello
alias-sync list <rc-file>
alias-sync diff [--master <file>] [--live <file>]
```

`--live` is for tests and evidence fixtures. Omit it to capture live aliases from an interactive bash. If that file is missing or unreadable, `diff` exits 2.

## Proof

From the repo root, `.agents/skills/verify-alias-sync/scripts/prove.sh` drives the CLI against temp-dir files (in sync, one changed alias, and a missing `--live` file), records the live shell diff without requiring this machine to match `aliases.master`, and checksums common rc files before and after to prove they were not written.
