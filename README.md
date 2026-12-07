# tracefleet
OpenTelemetry decision-replay observability layer for multi-agent fleets on the Lauren Tan / pstack stack

Project plan and standing rules: [HANDOFF.md](HANDOFF.md). Git is the only source of truth.

## Toolchain
- `mise install` pins node 26.14.0 and pnpm 12.26.0 (see `mise.toml`).
- `pnpm install`, then `pnpm test` and `pnpm smoke`.

## Sentry
`@tracefleet/telemetry` calls `Sentry.init` from `SENTRY_DSN`. Copy `.env.example` to `.env`
and set the DSN. With no DSN, Sentry stays disabled and `pnpm smoke` reports `enabled: false`.

## Trace replay
`pnpm replay` builds a chief-of-staff to worker trace from the scrubbed Grok 1.0.100 log fixture and prints the span tree. It writes a local JSONL file under the system temp directory. It does not call a model. OTLP export stays off unless `TRACEFLEET_OTLP_ENDPOINT` is set to a full traces URL such as `http://127.0.0.1:4318/v1/traces`.

## Local Grafana and Tempo
Loopback Grafana 13 and Tempo 3.1.1 for the nested chief-of-staff trace. Both packages are free, in Arch extra. The il00k check used Grafana 13.3.2 on 127.0.0.1:3001 and Tempo 3.1.1 on 127.0.0.1:3200, with OTLP HTTP on 4318, and the dashboard rendered trace `c00182b3d004fe45633de82a97d9b21e` (5 spans). Paths in this tree resolve through the state directory.

```bash
sudo pacman -S --needed grafana tempo
```

The packaged `/etc/tempo/config.yml` is a Tempo 2.x config and will not start Tempo 3.1.1. The run script passes `ops/observability/tempo/tempo.yaml` with `-config.expand-env=true`.

Runtime data, logs, plugins, and Tempo blocks go to `${XDG_STATE_HOME:-~/.local/state}/tracefleet`. When `XDG_STATE_HOME` is unset, the script uses `$HOME/.local/state`. Set `TRACEFLEET_STATE_DIR` to put that state somewhere else. `GRAFANA_HOMEPATH` defaults to `/usr/share/grafana`.

```bash
ops/bin/tracefleet-observability up
ops/bin/tracefleet-observability up --foreground
ops/bin/tracefleet-observability down
```

`up` runs Grafana and Tempo in the background. `up --foreground` keeps them attached to the terminal until Ctrl-C.

Grafana listens on http://127.0.0.1:3001 as an anonymous Viewer. Dashboard: http://127.0.0.1:3001/d/tracefleet-replay

Tempo HTTP is http://127.0.0.1:3200, gRPC is 127.0.0.1:9095, and OTLP HTTP is 127.0.0.1:4318.

Load a trace from a directory that contains `spans.jsonl`:

```bash
node packages/otel-spine/demo/load-spans.mjs /path/to/dir
```

That posts the spans to `http://127.0.0.1:4318`. The dashboard Trace ID box defaults to `c00182b3d004fe45633de82a97d9b21e`.

`node packages/otel-spine/demo/live-demo.mjs` runs `grok` and writes a new capture under the state directory. Stop Tempo first: the capture binds 127.0.0.1:4318 itself.

## alias-sync
`apps/alias-sync` compares the repo master list (`apps/alias-sync/aliases.master`) against
il00k's live shell aliases and reports drift. It never writes rc files.
`alias-sync diff` exits 0 when in sync and 1 when there is drift. See [apps/alias-sync/README.md](apps/alias-sync/README.md).
