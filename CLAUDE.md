<!-- potetos-for-everyone:begin -->
## potetos-for-everyone

For non-trivial engineering work, use the Agent Skill at `.agents/skills/poteto-mode/SKILL.md`.
It routes the task to a playbook, loads supporting skills progressively, prefers simple changes,
and requires evidence against the real artifact. Canonical skills are adapted from Lauren Tan's pstack.
If native skill discovery is unavailable, read that SKILL.md and its selected playbook manually.
<!-- potetos-for-everyone:end -->

# Brain

The `brain/` directory is an Obsidian vault — persistent memory across sessions.

- **Read first.** Read `brain/index.md`, then the brain files relevant to your task, before acting.
- **Index.** The hooks that rebuild `brain/index.md` are opt-in (see `CONTRIBUTING.md`). Without them, update the index by hand.
- **Write** after mistakes, corrections, or notable codebase learnings.
- **Structure:** One topic per file. Directories with `[[wikilink]]` indexes — no inlined content.
- **Maintain:** Delete outdated notes and stale artifacts.
