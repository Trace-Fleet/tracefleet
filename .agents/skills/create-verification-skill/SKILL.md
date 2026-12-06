---
name: create-verification-skill
description: Generate a project-local verification skill that drives the real app and captures evidence. Use when setting up automated verification for a repo.
---
# Create Verification Skill

1. Interview the repository to discover primary user-facing surfaces (web UI, CLI, API, app).
2. Identify the canonical local start command, ports, environment variables, and required seed data.
3. Determine how an agent can programmatically drive the system (browser/CDP, PTY/CLI, HTTP requests) and capture evidence (screenshots, transcripts, logs, exit codes).
4. Verify isolation requirements: identify if instances can run concurrently or need dedicated ports/profiles.
5. Create `.agents/skills/verify-<app>/SKILL.md` with explicit launch, drive, observe, and cleanup instructions.
6. A fix is done only when a regression test is committed with it. The test fails on the broken behavior and passes after the fix. Say that in the generated skill.
7. A fix is not done if it adds an explanatory or workaround comment, leaves commented-out code, or leaves the old bad pattern in place. Point at `no-comments`, `principle-subtract-before-you-add`, and `principle-encode-lessons-in-structure`.
