# Grok native OTEL

- Two exports use this name. Neither sends spans or parent links.
- CLI external stream: `GROK_EXTERNAL_OTEL=1` plus `OTEL_LOGS_EXPORTER=otlp` and/or `OTEL_METRICS_EXPORTER=otlp`, `http/protobuf`. Scope `ai.xai.grok_code`. Schema `grok_code.schema.version=v1`. Resource `service.name=grok-cli`. Logs are `grok_code.*`. Metrics are the `grok_code.*` meter. No traces exporter. `OTEL_RESOURCE_ATTRIBUTES` is ignored.
- `packages/otel-spine/test/fixtures/grok-1.0.106` is the scrubbed capture from il00k on 2026-12-10, grok 1.0.106 (`f5c6f2a85b5a`). Every log has empty `trace_id` and `span_id`. OTLP logs have no parent span field. An inbound TRACEPARENT is ignored. Account email, team identifier, and user identifier are new on this stream, scrubbed from the committed fixture, and dropped before a span or resource is recorded.

## Gaps in the 2026-12-10 capture

| field | what the body has |
| --- | --- |
| `vcs.ref.head.revision` | absent from the body; only `is_git_repo` boolean. Replay stamps `git rev-parse HEAD` from the working directory onto the chief-of-staff span and onto `used` links that have no revision of their own |
| `artifact.hash` | absent. Not inferred: the stream does not name a skill or a file |
| memory record id | absent; only `memory_enabled` |
| skill and file versions | absent; only `skill_count`, `plugin_count`, `hook_count`, `mcp_server_count` |
| `trace_id` / `span_id` | empty. inbound TRACEPARENT ignored |
| `cursor.*` enterprise export | not in this capture. the local CLI stream is not the Team Settings export, so that remains untested |

Metrics are present in scope `ai.xai.grok_code`: `grok_code.token.usage` by type, `cost.usage`, `turn.count`, `turn.ttft`, `turn.ttfm`, `tool.decision`, `tool.usage`, `session.count`, `startup.*`, `agent_build.*`, `spawn_actor.*`. Data points carry `session.id`, `model`, `tool_name`, and `outcome` only, so they can only join on `session.id`. Metrics replay is not built.

`packages/otel-spine/src/stamp.js` reads the working directory. `replayRecords` uses the process cwd. Live grok uses the `--cwd` directory. Live fixture uses the run directory. A directory that is not a git worktree is left unstamped. `vcs.repository.url.full` is set only when `origin` is an http(s) URL or a `git@host:path` URL with no userinfo. Skill-file `artifact.hash`, memory record ids, and the enterprise export still need another source.

- The spine keeps the chief-of-staff → worker trace. One chat span per `prompt.id`, one tool span per `tool_use_id`. A log span id is copied only when its trace id is empty or equals that delegation trace. A different trace id does not open a second tree. `grok_code.subagent` and `grok_code.skill_activated` stay events on the worker. Metrics are not replayed.
- Enterprise server export (Team Settings, OpenTelemetry Export) posts `/v1/logs` and `/v1/metrics` only. Scope `cursor.telemetry` `0.1.0`. Resource `service.name=cursor`. The wire reference says logs carry no `trace_id` or `span_id`. Delegation joins on `cursor.grok_bot.delegation.target_id` or `success.agentId`, not a span parent. Not wired. No capture in this repo.
- Agent SDK `OTEL_EXPORTER_OTLP_*` spans are a third stream. They are not this export.
- [agent-otel-kit](https://github.com/s3onghyun/agent-otel-kit) and [hermes-otel](https://github.com/briancaffey/hermes-otel) stay prior art. The collector GenAI normalizer rewrites existing trace attributes. It does not turn these logs into a parented trace. NOTICE.md records that neither tree was copied.
- Account identity stays off spans and out of committed files.
- Provenance is usage. A `subagent` span links to tool and skill spans under it, and a tool span links to earlier tool spans with the same `tracefleet.prompt.id`. The link attribute is `tracefleet.prov.relation=used`. `grok_code.tool_decision` is `decision` and `source` only. Content gates become `gen_ai.input.messages_ref`, not copied text. See [docs/provenance-reframe.md](../../docs/provenance-reframe.md).
- `pnpm live` receives the CLI log stream on `127.0.0.1` and `TRACEFLEET_LOG_PORT`. See [[codebase/live-demo]].

## Links
- [[index]]
- [[codebase/local-grafana-replay]]
- [[codebase/live-demo]]
