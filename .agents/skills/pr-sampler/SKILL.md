---
name: pr-sampler
description: >-
  Nightly sampler that picks recent tracefleet PRs and audits them against the standing rules:
  evidence present, tests pass, scope matches the description. Reports only. Triggers: "sample PRs", "nightly PR audit".
schedule: "Standalone order once each night (first scheduling cycle after 22:00 America/New_York) when PRs were opened or updated in the last 24 hours and no pr-sampler order has completed today. Route to provider claude."
---

# PR Sampler

Read-only audit. Never comment on, approve, merge, close, or push to a PR. Findings go in the yield message.

## Sample
- `gh pr list --state all --search "updated:>=$(date -d '24 hours ago' +%F)" --json number,title,state,headRefName,url`
- Audit every PR when there are 3 or fewer; otherwise pick 3 at random plus any PR merged in the window.

## Audit each sampled PR
1. Evidence: the description shows real command output, test results, or screenshots for the claim ([[standing-rules/verification-first]]). Missing evidence is a finding.
2. Checks: `gh pr checks <n>`; record failures.
3. Reproduce: in a throwaway worktree (`noodle worktree create pr-<n>-sample`), check out the head and run `pnpm install --frozen-lockfile && pnpm test && pnpm smoke`. Remove the worktree afterwards.
4. Scope: the diff (`gh pr diff <n>`) matches the stated intent; flag unrelated changes.
5. Source of truth: decisions referenced in the PR are committed in the repo ([[standing-rules/git-is-the-source-of-truth]]).

## Report
One yield with a row per PR: number, verdict (ok / needs evidence / failing / scope drift), the evidence for the verdict.
`noodle event emit --session $NOODLE_SESSION_ID stage_yield --payload '{"message": "pr-sampler: <summary>"}'`

Any follow-up comment or fix is a proposal for Ryan's explicit yes, not an action.
