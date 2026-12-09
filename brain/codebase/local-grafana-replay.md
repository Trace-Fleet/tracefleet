# Local Grafana replay

- Configs live in `ops/observability/grafana/` and `ops/observability/tempo/tempo.yaml`. Start them with `ops/bin/tracefleet-observability up|down`.
- Grafana 13.3.2 on Arch is `grafana server` with homepath `/usr/share/grafana`. `grafana-server` is removed. `preinstall_disabled = true` still blocks catalog downloads.
- Tempo 3.1.1 expands `${TRACEFLEET_STATE}` only when started with `-config.expand-env=true`. The packaged `/etc/tempo/config.yml` is a Tempo 2.x file and does not start 3.1.1.
- State directory is `${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet`. `TRACEFLEET_STATE_DIR` overrides it. Data, logs, and plugins stay out of the repo.
- Listen addresses stay `127.0.0.1`. Grafana anonymous role is Viewer on port 3001. Dashboard uid is `tracefleet-replay`. Tempo datasource uid is `tempo`. OTLP HTTP is port 4318.
- `packages/otel-spine/demo/load-spans.mjs` posts a caller's `spans.jsonl` to loopback. `live-demo.mjs` is a one-shot `grok` capture and binds `127.0.0.1:4318`. `pnpm live` is the interactive page. See [[codebase/live-demo]].
- Committed files must not contain identity attribute names. Build those names with `join`, as `packages/otel-spine/src/identity.js` does. `publicAttributes` strips them before export.

## Links
- [[index]]
- [[codebase/grok-native-otel]]
- [[codebase/live-demo]]
