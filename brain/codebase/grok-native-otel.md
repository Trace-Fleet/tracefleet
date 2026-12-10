# Grok native OTEL

- Two exports use this name. Neither sends spans or parent links.
- CLI external stream: `GROK_EXTERNAL_OTEL=1` plus `OTEL_LOGS_EXPORTER=otlp` and/or `OTEL_METRICS_EXPORTER=otlp`, `http/protobuf`. Scope `ai.xai.grok_code`. Schema `grok_code.schema.version=v1`. Resource `service.name=grok-cli`. Logs are `grok_code.*`. Metrics are the `grok_code.*` meter. No traces exporter. `OTEL_RESOURCE_ATTRIBUTES` is ignored.
- `packages/otel-spine/test/fixtures/grok-1.0.100` is a real scrubbed capture. Every log has empty `trace_id` and `span_id`. OTLP logs have no parent span field.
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
