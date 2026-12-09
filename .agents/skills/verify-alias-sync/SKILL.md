---
name: verify-alias-sync
description: >-
  Drive the tracefleet alias-sync CLI (apps/alias-sync) the way a user does and capture evidence:
  run hello, list, and report-only diff against temp-dir files and the live shell,
  record stdout, stderr and exit codes, require a seeded alias change to be named,
  and prove rc files are not written.
  Use before claiming any alias-sync change works, and for PR evidence.
---

# Verify alias-sync

Surface: a CLI (`apps/alias-sync/src/cli.js`, bin `alias-sync`). No server, ports, seed data, or auth.
Isolation: every run is a fresh process reading files; runs can be parallel. Never write to the user's real rc files.
Contract: `apps/alias-sync/aliases.master` is the source of truth. `alias-sync diff` compares it only against live interactive bash aliases (intended target: il00k), prints missing/extra/changed, and exits 0 if in sync or 1 if there is drift.

## Launch
From the repo root:
```
mise install && pnpm install --frozen-lockfile
```
Ready when `node apps/alias-sync/src/cli.js hello` prints `hello from alias-sync` with exit 0.

## Doctor (read-only; run first whenever anything looks off)
- `mise ls --current` shows node and pnpm at the versions pinned in `mise.toml`.
- `node --version` matches `mise.toml`.
- `git status -sb` so evidence names the exact commit under test.

## Drive
Run the real CLI, not the parser module:
1. `node apps/alias-sync/src/cli.js hello` -> exit 0, stdout `hello from alias-sync`.
2. `node apps/alias-sync/src/cli.js list apps/alias-sync/test/fixtures/sample.bashrc` -> exit 0, JSON with `cx`, `cy`, `ll`.
3. In-sync `--live` files written under `$EVID` (`sync.master` and `sync.live`, same aliases) -> exit 0 and stdout starts with `in sync`.
4. Seeded break: `break.master` changes the `__prove_break` value, then `diff --master "$EVID/break.master" --live "$EVID/sync.live"` -> exit 1. The first line is `drift: 0 missing, 0 extra, <n> changed`, and `__prove_break` (the name in `break.seed`) is a name line inside the `changed:` section. A name under `missing` or `extra` does not count. `bash .agents/skills/verify-alias-sync/scripts/prove.sh --check break` re-reads `$EVID` and exits 1 when that section does not name the seed.
5. Missing `--live` file: `diff --master "$EVID/sync.master" --live "$EVID/missing-live"` -> exit 2, stderr contains `cannot read live file`, stdout empty.
6. Live aliases: `bash -ic 'alias' > "$EVID/live-aliases.txt"` then `node apps/alias-sync/src/cli.js list "$EVID/live-aliases.txt"`. The output must contain every alias name in the capture. An empty capture lists `{}`. On Omarchy the aliases are not in `~/.bashrc`; always capture them from a live interactive shell.
7. Report-only diff of that capture, with `--live` and again with no `--live` (`diff --master "$ROOT/apps/alias-sync/aliases.master"`). Exit 0 and stdout starts with `in sync`, or exit 1 and stdout starts with `drift:`. Exit 2 is FAIL. Record the report. Do not require this machine to match `aliases.master`; that match is il00k, and a drift report here is the operator shell, not a product failure.
8. Error path: `node apps/alias-sync/src/cli.js nope` -> exit 2, stderr starts with `usage: alias-sync`.
9. Read-only proof: sha256 of common rc files (`~/.bashrc`, `~/.bash_profile`, `~/.profile`, `~/.bash_aliases`, `~/.zshrc`, `~/.zprofile`, `~/.config/fish/config.fish`) before Drive must match after Drive, including after the seeded break and both live diffs.

## Evidence
`scripts/prove.sh` runs Doctor + Drive and writes a transcript to `$EVID` (default `/tmp/verify-alias-sync/<UTC timestamp>/`): each command, its stdout, stderr and exit code, plus `summary.txt` with PASS/FAIL per step. Paste `summary.txt` and the commit SHA into the PR.
Proof standards: exercise the CLI binary path, not internal functions; check the exit code and the output together; a step that was not run is FAIL, not PASS; rc checksums must be unchanged.
A fix is done only when a regression test is committed with it: the test fails before the fix and passes after. `test/` and `scripts/prove.sh` are those permanent checks.
A fix is not done if it adds an explanatory or workaround comment, leaves commented-out code, or leaves the old bad pattern in place. That bar is `no-comments`, `principle-subtract-before-you-add`, and `principle-encode-lessons-in-structure`.

## Cleanup
Nothing to tear down. Keep the evidence directory; do not delete it.
