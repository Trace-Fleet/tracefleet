---
name: fleet-check
description: >-
  Morning read-only health check of the tracefleet fleet: toolchain, repo state, tests, Sentry smoke,
  noodle loop, and agent logins. Reports findings; changes nothing. Triggers: "fleet check", "morning check".
schedule: "Standalone order once each morning (first scheduling cycle after 07:00 America/New_York) when no fleet-check order has completed today. Route to provider claude. Read-only; never stack with execute."
---

# Fleet Check

Read-only. Never edit files, commit, push, merge, or message anyone. Findings go in the yield message.

## Checks (run each, record pass/fail with the actual output line)
1. Toolchain: `mise --version`, `mise ls --current`; every tool in `mise.toml` installed at the pinned version.
2. Repo: `git fetch origin` then `git status -sb`; flag uncommitted changes, ahead/behind counts, and branches older than 7 days with no PR.
3. Build health: `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm smoke`. Smoke must print `enabled:true` once `SENTRY_DSN` is set; `enabled:false` means the DSN is still missing.
4. Noodle: `noodle status`; flag failed orders or stuck cooks.
5. Logins (status only, never print tokens): `claude auth status`, `codex login status`, `gh auth status`.
6. Open PRs (if `gh` is signed in): `gh pr list --state open`; flag PRs with failing checks or no evidence section.

## Report
Emit one yield with a short table: check, status, evidence line, suggested next action.
`noodle event emit --session $NOODLE_SESSION_ID stage_yield --payload '{"message": "fleet-check: <summary>"}'`

Anything needing a destructive or external action goes in the report as a request for Ryan's explicit yes ([[standing-rules/act-only-on-ryans-explicit-yes]]).
