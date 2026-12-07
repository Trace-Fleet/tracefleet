# Live demo

- `pnpm live` serves one loopback page (`8790`, or `TRACEFLEET_LIVE_PORT`, else a free port). Run sends a prompt. Each run is its own trace.
- The tree matches replay: chief-of-staff, subagent worker, worker, chat, execute_tool. The page follows span start and end over Server-Sent Events, plus worker output.
- Backend `grok` spawns the grok CLI. Its OTLP log port is `TRACEFLEET_LOG_PORT` or ephemeral. It does not default to 4318.
- Backend `fixture` replays `packages/otel-spine/test/fixtures/grok-1.0.100` with that capture's gaps. It does not call a model. Default is `grok` when that executable is on `PATH`, otherwise `fixture`.
- `TRACEFLEET_OTLP_ENDPOINT` must pass `assertLoopback`. Finished spans go to state-dir JSONL (mode `0600`) and, when the endpoint is set, to that URL. The page links `http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=<id>`.
- SIGINT and SIGTERM cancel the worker process, mark open spans error, and flush JSONL. One run at a time. Runtime files stay outside the repo.

## Links
- [[index]]
- [[codebase/local-grafana-replay]]
- [[codebase/grok-native-otel]]
