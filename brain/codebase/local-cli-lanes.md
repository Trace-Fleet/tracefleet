# Local CLI lanes

- Cloud agents stay the default for repo code. A local CLI runs only when Ryan asks for one.
- `ops/bin/agent-run` is the on-demand launcher. Nothing starts until it is invoked.
- A CLI never pushes, opens a pull request, or touches GitHub. `agent-run` never calls `systemctl`, `gh`, or `git push`, and it does not touch noodle.
- A stop from Ryan means `agent-run stop-all`.

## Which CLI

- `claude`: multi-file, convention-heavy work. Fixed argv, permission mode `acceptEdits`, allow and deny lists in `ops/bin/agent-run.mjs`.
- `codex`: small self-contained tools with heavy edge-case tests. `codex exec --sandbox workspace-write`, `sandbox_workspace_write.network_access=false`, no network.
- `gemini`: read-only reviews. Not in rotation until a `gemini` binary is installed and verified on the box. `agent-run` exits 2 with `not in rotation` unless `gemini` is on `PATH` and `AGENT_RUN_ENABLE_GEMINI=1`. Enabled runs pass `--sandbox --approval-mode plan` only.
- Google Antigravity CLI `agy` is installed on the box and is not wired.

## Lane rules

- Root is `$AGENT_RUN_ROOT` or `~/code/tracefleet-wt`. Worktree `<root>/<slug>`, branch `<cli>/<slug>`, from `origin/main` after `git fetch origin`.
- Slug matches `^[a-z0-9][a-z0-9-]{0,40}$`. Refuse an existing path, an existing branch, the primary checkout, or a missing repo root.
- One run at a time. A second `run` refuses while a recorded pid is alive.
- `<evidence>/guard-bin` is prepended to `PATH`. Stubs log to `guard.log` and exit 1 for `systemctl`, `gh`, `curl`, `wget`, `sudo`, and `git push` / `git remote set-url` / `git config remote.*`. Other git commands exec the real git resolved before that `PATH` change.
- Argv is fixed. There is no user passthrough. The built argv must not contain `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`, `bypassPermissions`, `danger-full-access`, or `--yolo`.
- Env names matching `TOKEN`, `SECRET`, `KEY`, `PASSWORD`, or `DSN` are stripped. If that removes `GIT_CONFIG_KEY_*`, the whole `GIT_CONFIG_COUNT` / `KEY` / `VALUE` set goes with it so git still runs. Names only are logged. The CLIs use their own stored login.

## Evidence

- `<root>/evidence/<slug>-<UTC timestamp>/` sits outside the repo.
- `prompt.md`, `command.txt` (JSON argv, one line), `versions.txt` (`cli --version`, `HEAD`, base sha), `run.log`, `last-message.md`, `pid`, `exit-code`, `stripped-env.txt`, `guard.log`, `guard-bin/`.
- After exit, `agent-run collect <slug>` writes `diff.patch` (`base..HEAD` plus uncommitted), `status.txt`, `commits.txt`, keeps `guard.log`, and writes `pr-body.md`.

## Merge path

- The branch stays local until Ryan says yes to push.
- Then a draft PR. The body carries the `Generated-by: <cli> <version>` trailer from `pr-body.md`, plus the evidence path.
- CI, Bugbot, and CodeQL run. Fixes loop back onto the branch.
- `ops/bin/tf-gate <n>` is the merge-gate checker. It may not exist on main yet. Run it immediately before mark-ready or merge.
- Ryan's yes, then merge.

## Noodle

- Noodle 0.1.5 was evaluated as the dispatcher and rejected.
- `dispatcher/command.go` hardcodes `--permission-mode bypassPermissions` for claude and `--dangerously-bypass-approvals-and-sandbox` for codex.
- Agent args only append, so those flags stay.
- No gemini provider. No per-order env or `PATH`, so the guard cannot be installed.
- It always creates its own worktree and can merge into base on its own.
