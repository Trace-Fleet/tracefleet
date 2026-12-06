---
name: verify-alias-sync
description: >-
  Drive the tracefleet alias-sync CLI (apps/alias-sync) the way a user does and capture evidence:
  run its commands against a real rc file and the live shell's aliases, record stdout, stderr and exit codes.
  Use before claiming any alias-sync change works, and for PR evidence.
---

# Verify alias-sync

Surface: a CLI (`apps/alias-sync/src/cli.js`, bin `alias-sync`). No server, ports, seed data, or auth.
Isolation: every run is a fresh process reading files; runs can be parallel. Never write to the user's real rc files.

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
3. Live aliases: `bash -ic 'alias' > "$EVID/live-aliases.txt"` then `node apps/alias-sync/src/cli.js list "$EVID/live-aliases.txt"`. The output must contain every alias name in the live list (cx and cy on Ryan's Omarchy box). On Omarchy the aliases are not in `~/.bashrc`; always capture them from a live interactive shell.
4. Error path: `node apps/alias-sync/src/cli.js nope` -> exit 2, stderr starts with `usage: alias-sync`.

## Evidence
`scripts/prove.sh` runs Doctor + Drive and writes a transcript to `$EVID` (default `/tmp/verify-alias-sync/<UTC timestamp>/`): each command, its stdout, stderr and exit code, plus `summary.txt` with PASS/FAIL per step. Paste `summary.txt` and the commit SHA into the PR.
Proof standards: exercise the CLI binary path, not internal functions; check the exit code and the output together; a step that was not run is FAIL, not PASS.

## Cleanup
Nothing to tear down. Keep the evidence directory; do not delete it.
