# repo-sec-check baseline

- `repo-sec-check --strict` reports 0 findings on `main` since #68. `SECURITY.md` records how each category was resolved.
- The opengrep rule `agentguard.js-ssrf-fetch` flags every `fetch` whose URL is not a literal. For a loopback target, call `fetchLoopback` from `packages/otel-spine/demo/paths.mjs`. Do not add another `nosemgrep` comment.
- ShellCheck 0.10 reports SC2317 for a function that only a `trap` calls when the script ends in a top-level `exit`. Put the main flow in a function that returns the status.
- cfgaudit reports CFG067 for hooks in `.claude/settings.json` and in `.claude/settings.local.json`, even when Git ignores the file. Scan a clean checkout.
