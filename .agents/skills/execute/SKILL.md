---
name: execute
description: How tracefleet work gets done under noodle - worktree workflow, verification with mise/pnpm, commit conventions and scope discipline. Use for "execute", "implement", "build this".
schedule: "When backlog items are ready for implementation"
---

# Execute

Process only; the order prompt says what to build. Operate autonomously.

## 1. Scope
Read the order prompt and any linked plan under `brain/plans/`. Read `brain/index.md` and relevant notes. Write down what changes and what does not.

## 2. Worktree
Never edit main. `noodle worktree create <name>`, work with absolute paths or `noodle worktree exec <name> <cmd>`, never `cd` into the worktree. Finish with `noodle worktree merge <name>`.

## 3. Implement
Follow `.agents/skills/poteto-mode/SKILL.md` and its playbook for the task type. Smallest change that does the job; tests alongside behaviour.

## 4. Verify (all must pass before commit)
- `mise install` (toolchain pinned in `mise.toml`)
- `pnpm install --frozen-lockfile`
- `pnpm test`
- `pnpm smoke` (Sentry init; reports `enabled: false` without `SENTRY_DSN`)
- If a `verify-*` skill exists under `.agents/skills/`, run it for user-facing changes and keep its evidence.

## 5. Commit
Conventional commits: `<type>(<scope>): <description>`; types feat, fix, refactor, test, docs, chore. One logical change per commit. Never commit `.env` or secrets.

## 6. Yield
`noodle event emit --session $NOODLE_SESSION_ID stage_yield --payload '{"message": "Implemented: <summary>"}'`

## Scope discipline
No speculative features or compat shims. Out-of-scope findings go in the review notes. Wrong plan: flag it, don't silently deviate.
