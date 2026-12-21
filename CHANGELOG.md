# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

There are no release tags. Package versions are `0.0.0`. Everything below is unreleased.

## [Unreleased]

### Added

- [Quick start](docs/quick-start.md) and [Help](docs/help.md) guides, linked from the README, with matching GitHub Wiki pages in `docs/wiki/`.
- Chief-of-staff replay and live demo read the shared preferred-provider file and honor a valid confirmation newer than 24 hours, unless the caller already chose a provider or backend. Missing, stale, and invalid files are ignored. The reader never writes the file. Span attributes record the honored provider, its source, or why the file was ignored. Contract: [Trace-Fleet/tracefleet-health#7](https://github.com/Trace-Fleet/tracefleet-health/issues/7). Tracking: [#57](https://github.com/Trace-Fleet/tracefleet/issues/57).
- Semgrep Community Edition CI scan (`.github/workflows/semgrep.yml`): public rulesets `p/default` and `p/github-actions`, no `SEMGREP_APP_TOKEN`. Runs on every pull request (including Dependabot and Renovate), push to `main`/`master`, and daily. Pull requests baseline against the Actions merge-commit base so only new findings fail; pushes and schedule scan the full tree.
- Live-demo verification skill at [`.cursor/skills/verify-live-demo/SKILL.md`](.cursor/skills/verify-live-demo/SKILL.md). It posts the fixture run, polls Tempo, and checks the five-span tree and a used link.
- `pnpm live` (`5bf08e3`): one loopback page, port `8790` or the next free loopback port. A prompt opens a chief-of-staff span, passes a W3C `traceparent` to the worker, and streams the span tree. `fixture` replays `grok-1.0.106` and does not call a model. `grok` runs the CLI and receives its logs on `127.0.0.1`. Finished spans go to mode `0600` `spans.jsonl` and, when `TRACEFLEET_OTLP_ENDPOINT` is a loopback URL, are posted there. Closed spans older than 8 hours leave memory and stay readable from `GET /runs/<id>/spans`. A chat-span degradation finding writes a mode `0600` incident file that only this process can download.
- Grok external OTEL logs become one replay tree (`01c1e24`). The CLI export is logs and metrics and has no span parentage. Documented `grok_code` events are attached to the chief-of-staff trace. A log span id is copied only when its trace id is empty or equal to that trace, so a different log trace id does not start a second tree. `live-demo.mjs` receives the logs on an ephemeral `127.0.0.1` port and posts the finished spans to `http://127.0.0.1:4319/v1/traces`.
- Span links record what a delegation or tool call used (`ae57472`). A `subagent` span links to the tool and skill spans under it. A tool span links to earlier tool spans that share its `tracefleet.prompt.id`. The link attribute is `tracefleet.prov.relation=used`. Prompt and tool text are dropped. A content gate stores `gen_ai.input.messages_ref` instead. Skill spans also set `gen_ai.skill.name`. `gen_ai.conversation.id` repeats `tracefleet.session.id`. The `grok-1.0.106` capture has no git revision or artifact hash. Replay stamps `vcs.ref.head.revision` from the working repo and does not invent `artifact.hash`.
- Milestone 1 90-second demo video at [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4), linked from the README.
- Milestone 1 evidence in [docs/evidence/milestone-1.md](docs/evidence/milestone-1.md): squash merges #3, #6, #4, and #5, replay trace `c00182b3d004fe45633de82a97d9b21e`, the 90-second recording checksum, and the 2026-12-07 kill-switch retest. The recording file stays on the maintainer host; it is now also committed at [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4).
- Open-source docs: README, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, SUPPORT, NOTICE, this changelog, issue templates, and a pull request template. The README covers the milestone 1 replay, the example trace, and the noodle stop.
- Loopback Grafana 13.3.2 and Tempo 3.1.1 replay under `ops/observability`. User processes on `127.0.0.1`, binaries not vendored. Dashboard `http://127.0.0.1:3001/d/tracefleet-replay`. Trace `c00182b3d004fe45633de82a97d9b21e`.
- User systemd units `tracefleet-tempo.service`, `tracefleet-grafana.service`, `tracefleet-live.service`, and `tracefleet-observability.target`, installed by `ops/bin/install-observability-units`. The script does not enable or start them.
- `@tracefleet/otel-spine`: chief-of-staff to worker replay, W3C `traceparent` propagation, GenAI span attributes, owner-only JSONL export, and optional OTLP (`181ecba`).
- `@tracefleet/alias-sync`: report-only alias diff.
- `@tracefleet/telemetry`: Sentry init, disabled when `SENTRY_DSN` is unset.
- mise and pnpm workspace, noodle user unit, comment check, regression-test check, and CodeQL.
- Skill and brain files from `potetos-for-everyone` 0.1.0 and brainmaxxing `ec4d8e4`. See [NOTICE.md](NOTICE.md).

### Changed

- `repo-sec-check --strict` reports 0 findings, down from 33 ([#68](https://github.com/Trace-Fleet/tracefleet/issues/68)). [SECURITY.md](SECURITY.md#local-scan-baseline) records how each category was resolved.
- Claude Code hooks are opt-in. `.claude/settings.json` moved to `.claude/hooks/settings.local.example.json`. See [CONTRIBUTING.md](CONTRIBUTING.md#claude-code-hooks).
- `pnpm-workspace.yaml` sets `blockExoticSubdeps: true`, `minimumReleaseAge: 10080`, and `trustPolicy: no-downgrade` so the Semgrep pnpm rulesets pass on a full tree scan.
- `adapters/backlog-sync` builds the tags JSON array without mutating `IFS` globally.
- `@sentry/node` from 11.23.0 to 11.25.0; refresh NOTICE lockfile inventory.
- `actions/dependency-review-action` from 4.9.0 to 5.0.1 (pinned SHA).
- `pnpm/action-setup` in Test CI from 4.2.0 to 6.1.1 (pinned SHA).
- `actions/checkout` across workflows from 6.1.0 to 7.0.1 (pinned SHA).
- `actions/setup-node` in Test CI from 6.5.0 to 7.2.0 (pinned SHA).
- Node from 26.14.0 to 26.15.0 and pnpm from 12.26.0 to 12.29.0 in `mise.toml`, `package.json`, and Test CI. `engines.node` is now `>=26.15.0`.
- Semgrep CI container from 1.188.0 to 1.189.0 (pinned index digest).
- Workflow lint (`actionlint` and offline `zizmor`) runs on every pull request and every push to `main`, not only when `.github/**` changes, so those check names can be required without leaving unrelated PRs waiting. SARIF upload is skipped on Dependabot `push` runs (read-only token); the fail-on-findings step still runs.
- Dependency version updates switch from Dependabot to Mend Renovate (`renovate.json`), and `.github/dependabot.yml` is removed. Renovate holds each release for 5 days (`minimumReleaseAge`) before proposing it. It groups npm, mise tool, and GitHub Actions non-major updates into one PR each. Every `github/codeql-action/*` step stays in one `codeql-action` group, and the `node` and `pnpm` pins stay in one `node and pnpm toolchain` group, both for all update types. `minimumReleaseAgePackageManagerSync: true` syncs npm updates to pnpm's 7-day `minimumReleaseAge` in `pnpm-workspace.yaml`, while GitHub Actions and mise stay at 5 days. The `node and pnpm toolchain` group waits 7 days for all its members so they move together. Major updates stay out of the group PRs. PRs get the `dependencies` label, and automerge is off. Updates are proposed before 6am UTC on Mondays and listed on the Dependency Dashboard issue. GitHub's Dependabot security alerts stay enabled; Renovate does not govern Dependabot security-update PRs.
- Dependency version updates switch back from Mend Renovate to GitHub Dependabot (`.github/dependabot.yml`), and `renovate.json` is removed. This replaces the Renovate setup described in the previous entry. npm and GitHub Actions are checked weekly with a 7-day cooldown. Minor and patch updates share one PR per ecosystem, every `github/codeql-action/*` step stays in one `codeql-action` group for all update types, and other majors get their own PRs. The `mise.toml` tools, the Semgrep container digest, and the Node, pnpm, actionlint, and zizmor versions in workflows now need manual bumps.
- Default replay fixture is the scrubbed grok 1.0.106 capture (`f5c6f2a85b5a`) from il00k on 2026-12-10. `grok-1.0.100` is removed. That capture has empty trace and span ids, ignores an inbound TRACEPARENT, and has no `vcs.ref.head.revision` (only `is_git_repo`), no `artifact.hash`, no memory record id (only `memory_enabled`), and no skill or file versions (only `skill_count`, `plugin_count`, `hook_count`, `mcp_server_count`). Metrics in scope `ai.xai.grok_code` (`grok_code.token.usage` by type, `cost.usage`, `turn.count`, `turn.ttft`, `turn.ttfm`, `tool.decision`, `tool.usage`, `session.count`, `startup.*`, `agent_build.*`, `spawn_actor.*`) carry `session.id`, `model`, `tool_name`, and `outcome` only, so they join only on `session.id`. Metrics replay is not built. The local CLI stream is not the Team Settings `cursor.*` export, so that export remains untested. Account email, team identifier, and user identifier are new on this stream, scrubbed from the committed fixture, and dropped before a span or resource is recorded. Replay stamps the working-repo git HEAD. Skill-file hashes, memory record ids, and the enterprise export still need another source.
- The noodle unit on `main` does not open a browser when it starts.
- Local Tempo OTLP HTTP listens on `127.0.0.1:4319`. `load-spans` posts there by default.

### Fixed

- `ops/bin/xdg-open` refuses a debugging endpoint whose host is not `127.0.0.1` or `localhost`, and it refuses redirects. Before, `TRACEFLEET_CDP_URL` or a `TRACEFLEET_CDP_PORT` such as `9322@host` could send its requests to another machine. It also refuses a `webSocketDebuggerUrl` on another host.
- Loopback endpoints with credentials, including `TRACEFLEET_OTLP_ENDPOINT` for `pnpm live`, are an error. Before, requests to them failed without a message.
- CodeQL workflow pins `github/codeql-action/init` and `analyze` to the same v4.39.7 commit SHA so Analyze no longer fails when only one sub-action is bumped.
- `packages/otel-spine/demo/live-demo.mjs` binds an ephemeral loopback port for the one-shot grok log receiver.
- Grafana's Tempo datasource is installed as catalog plugin 13.5.1 before Grafana starts. The replay dashboard queries by trace id over the last 6 hours, and fixture spans are shifted onto the run clock.
- `xdg-open` keeps the opened tab, its fragment, and one lock (`79bbd3f`).
- Replay span ids stay unique across a spawned worker, and the JSONL file is created with mode `0600` (`181ecba`).
- `alias-sync` exits 2 when the live alias file cannot be read, and it keeps bash quoting rules.
