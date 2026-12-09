# Grok native OTEL

- Grok Build external OTEL (`GROK_EXTERNAL_OTEL=1`, `OTEL_LOGS_EXPORTER=otlp`, http/protobuf) exports logs and metrics. The 1.0.100 capture's log records have empty trace and span ids, so the spine owns the trace context.
- `packages/otel-spine` attaches `grok_code.*` records by `session.id` (agent), `prompt.id` (llm), and `tool_use_id` (tool), in `event.sequence` order.
- [agent-otel-kit](https://github.com/s3onghyun/agent-otel-kit) and [hermes-otel](https://github.com/briancaffey/hermes-otel) are Apache-2.0 and maintained. Neither is a JS/TS spine. Borrow the hierarchy, W3C handoff, and local fan-out. Do not fork either repo.
- Account identity stays off spans and out of committed files.
- `pnpm live` receives the grok log stream on `127.0.0.1` and `TRACEFLEET_LOG_PORT` (ephemeral by default, not 4318). See [[codebase/live-demo]].

## Links
- [[index]]
- [[codebase/local-grafana-replay]]
