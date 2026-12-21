# Tracefleet — Full Project Handoff
Owner: Tracefleet Lead · Received 2026-12-06 9:50 AM ET (t10u)
Status: PoC days 9–12. Foundation (steps 1–8) and the alias-sync verification loop are done. The default fixture is grok 1.0.106 (`f5c6f2a85b5a`), captured on il00k 2026-12-10. Replay stamps the working-repo git HEAD. Skill-file hashes remain a gap: the CLI stream does not name the files. main at 6de410b (#30).
Source of truth: Git. This file is a plan in the repository, not a second store.

## Goal
Build an OpenTelemetry-based decision-replay observability layer for multi-agent fleets running on the Lauren Tan / pstack stack (Omarchy + potetos-for-everyone).
PoC target: a 90-second nested trace replay (chief-of-staff → worker) submitted to Grok for Builders.

## Standing Rules
- Git is the only source of truth. No Neon, Mem0, external memory stores, or old-project connectors.
- Verification-first. Nothing ships without evidence.
- Every correction becomes an automated regression test before the PR closes.
  1. Catch it: a test that fails on the broken behavior.
  2. Fix the cause.
  3. Commit that test with the fix. It passes after and fails before.
  Example: `563697e` (`fix(alias-sync): exit 2 when the live file cannot be read`) adds the missing `--live` case to `apps/alias-sync/test/cli.test.js`. A doc-only or untestable fix uses the `no-regression-test` label instead of a test file.
- Delete a bad pattern. The repo is the agent's largest input, so an old workaround teaches the next agent to repeat it (Lauren Tan, "All Code Is Slop (Except Mine)", AI Engineer CODE, Nov 11). Remove it.
- Hard isolation from any personal lane.
- Only act on Ryan's explicit yes in chat.
- Follow Tan's method: marketplace installs first, then skills, then bots defined by reverse-interview (Dr Eggbot pattern).
- When creating or recommending bots: pull Lauren Tan's stack (pstack + potetos-for-everyone) and any of her published marketplace bots first. For anything missing, use the Dr Eggbot reverse-interview flow. Do not hand-write personas.
- Merge gate (non-skippable).
Before marking any PR ready or merging it, and immediately before that action:
1. Fetch the unresolved Bugbot review threads on the exact head commit.
2. Fetch the open code-scanning (CodeQL) alerts on the PR.
3. If either list is non-empty, stop, report the findings verbatim, and do not mark ready or merge until they are fixed or explicitly waived by Ryan.
Checks green is not sufficient evidence. The gate is: checks green AND zero unresolved Bugbot findings AND zero open code-scanning alerts on this head, inspected immediately before the merge action. CI workflow inventory: [CONTRIBUTING.md](CONTRIBUTING.md#ci-checks). CodeQL requires one shared `github/codeql-action/*` SHA per workflow; Dependabot groups those bumps (see [.github/dependabot.yml](.github/dependabot.yml)). `repo-sec-check --strict` reports 0 findings on `main` since #68; see [SECURITY.md](SECURITY.md#local-scan-baseline). Dependency updates come from GitHub Dependabot. Its version-update PRs wait out a 7-day cooldown and are never automerged.
- Keep status current: a PR that changes project status also updates this file's Status line and Next Immediate Action, and any other status doc it makes stale, in the same PR. Evidence before claims.

## Circle Back
- Lauren Tan's Dune framework. Parked as a post-Builders item: an architecture rewrite that organizes code around features and typed interfaces, run as a week-three experiment only after the replay layer is proven. Status: not started. Do not start it.
- Multi-agent input support. Parked as a post-Builders item: record agents other than Grok without depending on a Grok run, including Claude Code, Codex, Antigravity (agy), and the other agents in Omarchy's AI menus. Omarchy 4.6.1 lists them in `/usr/share/omarchy/default/omarchy/omarchy-menu.jsonc` (AI > CLI, lines 331-350; AI > Desktop, lines 323-330 and 356-359). Installed on il00k 2026-12-10: claude 2.1.341, codex 0.175.0, agy 1.5.28, cursor-agent, grok 1.0.106, pi 1.8.0. Claude Code's native OTLP logs are enabled on il00k (`~/.claude/settings.json`: `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_LOGS_EXPORTER=otlp`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/json`) and go to 127.0.0.1 on tracefleet-health-collector.service (another project's collector). Its event names (`user_prompt`, `api_request`, `tool_decision`, `tool_result`, `assistant_response`) and ids (`prompt.id`, `tool_use_id`, `session.id`, `event.sequence`) match what the spine reads. Four spine changes are needed: an OTLP http/json logs decoder beside the protobuf decoder in `packages/otel-spine/src/decode-logs.js`; `/v1/logs` ingest in `packages/otel-spine/demo/live-server.mjs` that does not require an active Grok run (today it requires `grokSink`, and backend must be grok or fixture); a per-agent event map (e.g. `claude_code.*`) passed to `packages/otel-spine/src/attach.js`, whose `EVENT_TARGET` is already a parameter; and a scrubbed captured fixture for that agent. Port routing off that collector is an open decision. Tracking issue: #31. Status: not started. Do not start it.

## Browser policy for noodle

`ops/bin/xdg-open` is a shell shim that runs `ops/bin/xdg-open.mjs` with `mise exec`, so the noodle unit gets Node 26. Http(s) URLs go to a dedicated Chrome. The profile is `${TRACEFLEET_BROWSER_PROFILE:-$HOME/.local/state/tracefleet/chrome-profile}`. It is not the everyday Chrome window or session, and logins are not shared. Keep that profile signed out of everything.

The binary is the first `google-chrome-stable` on `PATH`, otherwise `google-chrome`. It is started detached only when `http://127.0.0.1:${TRACEFLEET_CDP_PORT:-9322}/json/version` is down. The flags are `--user-data-dir` for that profile, `--remote-debugging-address=127.0.0.1`, `--remote-debugging-port` (9322 unless `TRACEFLEET_CDP_PORT` is set), `--no-first-run`, and `--no-default-browser-check`. The URL is an argument, so that one window opens on the requested page. No new-window flag is added. CDP listens on 127.0.0.1, so any local process can drive this profile. `TRACEFLEET_CDP_URL`, when set, replaces that endpoint and Chrome is not launched. An endpoint or a `webSocketDebuggerUrl` whose host is not `127.0.0.1` or `localhost` is an error. The tests use it.

Open, close, and status hold an exclusive `flock` on `${XDG_RUNTIME_DIR:-/tmp}/tracefleet-xdg-open.lock` until the operation finishes. The lock drops when that process exits, so a dead holder cannot leave a file that a later process renames out from under a live one. Except for `--help`, a run deletes `${XDG_RUNTIME_DIR:-/tmp}/tracefleet-browser` if the old marker directory is still there. Pages are `GET /json/list` entries whose `type` is `page`. An origin is `scheme://host:port`: the scheme and host are lowercased, userinfo, path, query, and fragment are dropped, and a missing port becomes 80 for http or 443 for https. An IPv6 host keeps a single pair of brackets. A tab of that origin is moved with `Page.navigate` on its `webSocketDebuggerUrl`, then `/json/activate/<id>`. The navigate URL keeps its fragment. A different origin is `PUT /json/new?` plus the percent-encoded URL, so the fragment is part of the query instead of being stripped by the HTTP client. If the launch tab is not listed within a few seconds, the stand-in creates it the same way. A startup tab at `about:blank`, `chrome://newtab`, or `chrome://new-tab-page` is closed once a requested page is open, except the tab this open just created or navigated.

`--close <url-or-origin>` closes every page tab of that origin with `/json/close/<id>`. `--close-all` closes every page tab. If none remain, the stand-in sends `Browser.close` on the socket from `/json/version`, and that Chrome exits. `--status` prints the open origins, one per line. When the debugging port is down, `--close`, `--close-all`, and `--status` exit 0 and do not start Chrome. A value that is not an http(s) URL is passed to the first other `xdg-open` on `PATH`, or to `/usr/bin/xdg-open`.

A tab closes only when `--close` or `--close-all` runs. Noodle calls neither. For the dashboard, done is a stop of `noodle-tracefleet.service`: `ExecStopPost` runs `--close http://localhost:3000` for every `SERVICE_RESULT`, including `timeout`, `signal`, and `exit-code`. A crash-restart closes the tab, and the next open starts it again. Closing the window by hand exits Chrome with that window, and the next open starts it again. If the process is still up with no page tabs, the next open creates one. Only programs whose `PATH` puts `ops/bin` first are covered. The noodle unit does that. If neither Chrome binary is on `PATH`, an open fails with `xdg-open: google-chrome-stable or google-chrome not found on PATH`. The unit sets no `DISPLAY` or `WAYLAND_DISPLAY`. The user manager must already have the graphical session environment. Omarchy's uwsm does that.

## Foundation Sequence (in order)
Status: done.
1. mise + pnpm installed and verified.
2. Aliases cx, cy, Grok confirmed working.
3. pstack installed from marketplace + potetos-for-everyone (zero-dep fallback).
4. /setup-pstack run once.
5. brainmaxxing installed and seeded with the three standing rules.
6. noodle installed with morning fleet-check + nightly PR-sampler skills.
7. Verification-skill interview completed on a trivial alias-sync / hello-world app.
8. Dr Eggbot reverse-interview used to generate the final one-job spec for Tracefleet Lead (and later the personal bot).

## Observability Layer (the product)
- The spine is new code in `packages/otel-spine`. [agent-otel-kit](https://github.com/s3onghyun/agent-otel-kit) and [hermes-otel](https://github.com/briancaffey/hermes-otel) were evaluated and were not used as a code base. No code from either repository is in this tree. See [NOTICE.md](NOTICE.md).
- The spine uses a nested span hierarchy (agent, llm, tool, skill, subagent), W3C Trace Context propagation, fan-out to a local JSONL file and an optional OTLP endpoint, and GenAI semantic-convention attributes plus delegation attributes.
- Provenance gap: a replay should say which inputs a delegation or tool call used (the prompt, a skill and its version, a memory or file version, an earlier tool result, or an earlier span) without storing the text. Status: recorded for what the stream identifies. A `subagent` span links to the tool and skill spans under it. A tool span links to earlier tool spans that share its `tracefleet.prompt.id`. The link attribute is `tracefleet.prov.relation=used`. Skill spans keep `tracefleet.skill.name` and also emit `gen_ai.skill.name`, plus `gen_ai.skill.source.uri` when a source URI is known. When a record carries `vcs.ref.head.revision` or `artifact.hash`, that value is set on the span or the link that used it. The grok 1.0.106 capture (il00k, 2026-12-10, `f5c6f2a85b5a`) has neither: `is_git_repo` is a boolean, the HEAD sha is not in any body, and `artifact.hash` is absent. Replay stamps the missing git revision from the working repo at record time. `vcs.ref.head.revision` is set on the chief-of-staff span (attributes and resource) and on `used` links that do not already carry a revision, a repository URL, or `artifact.hash`. `vcs.repository.url.full` is set from `origin` when that URL has no userinfo. `pnpm replay` reads the process cwd. The live grok backend reads the directory passed to `--cwd`. The live fixture backend reads the run directory. A directory that is not inside a git worktree stays unstamped. `artifact.hash` stays absent unless a record already carried it: the stream does not identify a skill file. `service.version` is the CLI build `1.0.106 (f5c6f2a85b5a)`. `gen_ai.conversation.id` repeats `tracefleet.session.id`. When a content gate is on, the span stores `gen_ai.input.messages_ref` and not the prompt or tool text. `grok_code.tool_decision` stays a permission decision (`decision`, `source`). The native stream has `memory_enabled` and no memory record id, and `skill_count`, `plugin_count`, `hook_count`, and `mcp_server_count` with no skill or file versions. Account email, team identifier, and user identifier are new on this stream; they are scrubbed from the committed fixture and dropped before a span or resource is recorded. The recorded gap list is under Next Immediate Action. Reframe: [docs/provenance-reframe.md](docs/provenance-reframe.md).
- Consume Grok Build's native external OTEL stream where possible (avoid re-instrumenting). The CLI stream (`GROK_EXTERNAL_OTEL`) and the enterprise server-side export are logs and metrics only. Neither carries span parentage. The spine builds one chief-of-staff → worker trace from the CLI logs.
- Decision Replay dashboard (Grafana): click a chief-of-staff span, see the full delegation tree.
- Grafana 13 does not bundle the Tempo datasource. `preinstall_disabled` stays true. `ops/bin/tracefleet-observability ensure-plugin` installs catalog plugin `tempo` at the version in `ops/observability/grafana/tempo-plugin.version` (13.5.1) into the state plugins directory when that version is absent. `tracefleet-grafana.service` runs it before `grafana server`. `--uninstall` does not delete state.
- The replay dashboard's traces panel uses `queryType` `traceId` and a time range of `now-6h` to `now`. `tracefleet-observability verify <trace-id>` posts that stored target to Grafana `/api/ds/query`.
- Milestone-1 demo check: [`.cursor/skills/verify-live-demo/SKILL.md`](.cursor/skills/verify-live-demo/SKILL.md). One command posts the fixture run to the live demo, polls Tempo, and checks the five-span tree plus a `tracefleet.prov.relation=used` link.
- `pnpm replay` and the live fixture backend shift captured event times onto the run clock. Relative offsets and parent links stay as recorded.
- Kill switch: `systemctl --user stop noodle-tracefleet.service`. That stop disables the unit. The next `systemctl --user start` enables it again, and until that start a login does not bring it back. Decisions are in [docs/kill-switch-interrogate.md](docs/kill-switch-interrogate.md). The fixed unit and wrapper (#25, 2fc0786) are deployed on il00k (2026-12-10 09:21 ET, Ryan's yes). The Hyprland fleet-stop / fleet-start hotkeys were dropped (Ryan, 2026-12-10).

## 15-Day PoC Path
- Days 1–4: Foundation (steps 1–8). Status: done.
- Days 5–8: Alias-sync CLI + verification loop proven (one PR ships on evidence alone). Status: done.
- Days 9–12: otel spine, GenAI and delegation attributes, W3C propagation. Status: the spine replays chief-of-staff → worker from Grok CLI external logs (`packages/otel-spine`, fixture `grok-1.0.106`, captured on il00k 2026-12-10, client `1.0.106 (f5c6f2a85b5a)`). Those logs have empty trace and span ids, and an inbound TRACEPARENT is ignored. There is no native span tree to consume. Metrics in scope `ai.xai.grok_code` are present and are not replayed; data points join only on `session.id`. The enterprise `cursor.*` export was not in this capture (the local CLI stream is not the Team Settings export) and is not wired. `packages/otel-spine/demo/live-demo.mjs` posts finished spans to `http://127.0.0.1:4319/v1/traces`.
- Days 13–15: Replay dashboard + 90-second demo video + kill-switch test. Status: dashboard done (#5, 1047bc5), 90-second video done (#9, 1201a62), kill-switch retest done (docs/evidence/milestone-1.md, 2026-12-07). Kill-switch TLA+ model and il00k replay done ([docs/kill-switch-model/](docs/kill-switch-model/)). Findings 1, 2, 4, 5, and 6 are fixed on this branch. Finding 3 is accepted. Finding 7 is dropped until cloud-agent handoffs exist. Decisions: [docs/kill-switch-interrogate.md](docs/kill-switch-interrogate.md). The fixed unit and wrapper are deployed on il00k (2026-12-10 09:21 ET).
- Grok for Builders application: confirmed submitted as of 2026-12-09 (Ryan).

### potetos-for-everyone skills to pull in when needed
- These skills exist in potetos-for-everyone (TheOnlyFusionCube/potetos-for-everyone, main at 79595c9, version 0.1.0) but are not in the repo's committed `.agents/skills`. Pull them in only when a PoC step needs them.
  - statechart: kill-switch stop and drain model and the 2026-12-10 il00k replay are in [docs/kill-switch-model/](docs/kill-switch-model/). Decisions on the seven findings are in [docs/kill-switch-interrogate.md](docs/kill-switch-interrogate.md). Findings 1, 2, 4, 5, and 6 are fixed on this branch. Finding 3 is accepted. Finding 7 is dropped until cloud-agent handoffs exist.
  - benchmark-checklist and principle-explain-the-number: measure tracing overhead and report the numbers honestly.
- The two verification skills already committed in `.agents/skills`, create-verification-skill and maintain-verification-skill, differ from the potetos-for-everyone 79595c9 copies. Diff them before PoC days 5–8 (the alias-sync verification loop), and do not swap them blindly. Status: not verified (skipped; no record that the diff was done).

## Bots
- Tracefleet Lead (this bot): primary project bot; machine work, coding, verification.
- Personal bot created last, only after the project lane is proven. Dedicated workspace, personal connectors only, native Grok Bot memory only, lane seal in the first line of instructions.
- Bot creation happens in the Grok app (or by Leo). Tracefleet Lead does not create other bots.
- Marketplace first: pstack is already installed. Use Dr Eggbot for new bot specs.

## Tracefleet Lead owns
Everything on the Omarchy box; the Git repo (Trace-Fleet/tracefleet); implementation of foundation and observability layer; evidence for every claim.

## Ryan owns
Fresh Omarchy install and USB boot; GitHub org/repo creation and access grants; explicit "yes" before any destructive or external action; final personal-bot creation.

## Next Immediate Action
1. Done (il00k, 2026-12-10): a fresh grok 1.0.106 (`f5c6f2a85b5a`) capture replaced the grok-1.0.100 fixture. Account email, team identifier, and user identifier are new on that stream and are scrubbed from the committed fixture.
2. Recorded gaps in that capture. Absent: `vcs.ref.head.revision` (only `is_git_repo`; the HEAD sha is not in any body), `artifact.hash`, a memory record id (only `memory_enabled`), and skill and file versions (only `skill_count`, `plugin_count`, `hook_count`, `mcp_server_count`). `trace_id` and `span_id` are empty, and an inbound TRACEPARENT is ignored. No `cursor.*` enterprise export: the local CLI stream is not the Team Settings export, so that remains untested. Metrics are present in scope `ai.xai.grok_code` (`grok_code.token.usage` by type, `cost.usage`, `turn.count`, `turn.ttft`, `turn.ttfm`, `tool.decision`, `tool.usage`, `session.count`, `startup.*`, `agent_build.*`, `spawn_actor.*`). Data points carry `session.id`, `model`, `tool_name`, and `outcome` only, so they can only join on `session.id`. Metrics replay is not built.
3. Working-repo revision is stamped at record time (`vcs.ref.head.revision` from `git rev-parse HEAD` on the chief-of-staff span and on `used` links that had no revision of their own). Still open: skill-file `artifact.hash` (the stream does not name a skill or a file, and none is inferred), a memory record id, skill and file versions beyond that revision, empty trace and span ids, and the enterprise `cursor.*` export.

Done on il00k, 2026-12-10 ET, when main was `9de5f93`.
- `~/code/tracefleet` fast-forwarded to `9de5f93`. `tracefleet-live` restarted at 10:19 ET on code that includes #18, #20, and #21.
- Live-demo verification (#22) passed. Fixture-replay trace `5aa923d0552b0c01477e6d3896335dec`, spans=5, used=1, result=PASS. `tracefleet-observability verify` printed spans=5, exit 0. Grafana dashboard `tracefleet-replay` shows the five-span chain: invoke_agent chief-of-staff, subagent worker, invoke_agent worker, chat grok-4.7, execute_tool run_terminal_command; duration 7.15s. Evidence files: `~/.local/share/tracefleet/verify-2026-12-10/`.
- Kill-switch unit and wrapper (#25, `2fc0786`) deployed at 09:21 ET on Ryan's yes. The journal showed ExecStop disabling the unit and ExecStartPre re-enabling it.
- #28 (`9de5f93`) is merged and deployed. Stale `.noodle/sessions/*/process.json` files are removed before noodle start, so a reused pid cannot SIGTERM an unrelated process group. A noodle restart at 11:08 ET left `tracefleet-live` on the same PID, with no collateral SIGTERM. The upstream identity check is [poteto/noodle#28](https://github.com/poteto/noodle/issues/28).
