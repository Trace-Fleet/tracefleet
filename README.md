# tracefleet

Tracefleet is an OpenTelemetry decision-replay layer for multi-agent fleets: it captures a chief-of-staff to worker agent run as a nested trace and replays it.

`packages/otel-spine` records a chief-of-staff span, propagates [W3C Trace Context](https://www.w3.org/TR/trace-context/) to a worker, and attaches [OpenTelemetry GenAI semantic-convention](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/) spans for the worker's model and tool calls. The spine is code in this repository. [NOTICE.md](NOTICE.md) records prior art and copied files. The fleet stack is [pstack](https://github.com/cursor/plugins/tree/main/pstack).

Status is pre-1.0. Workspace packages are version `0.0.0`. There is no release tag.

## Run

### Prerequisites

[mise](https://mise.jdx.dev/) reads [`mise.toml`](mise.toml), which pins Node 26.14.0, pnpm 12.26.0, and noodle 0.1.5. [`package.json`](package.json) requires Node `>=26.14.0` and sets `packageManager` to `pnpm@12.26.0`.

```sh
mise install
```

### Install and replay

From the repository root:

```sh
pnpm install
pnpm replay
```

`pnpm replay` runs [`packages/otel-spine/src/replay.js`](packages/otel-spine/src/replay.js). It rebuilds the trace from the recorded fixture [`packages/otel-spine/test/fixtures/grok-1.0.100`](packages/otel-spine/test/fixtures/grok-1.0.100). Those records have empty trace and span ids, so the spine assigns ids. The counter in [`createIds`](packages/otel-spine/src/spans.js) starts at 1, and the command prints trace `00000000000000000000000000000001`. It does not call a model.

The command prints the span chain, that trace id, the tree, and `jsonl=<path>`. The file is mode `0600`, at `tracefleet-replay-*/spans.jsonl` under the system temp directory.

OTLP export stays off unless `TRACEFLEET_OTLP_ENDPOINT` is an `http` or `https` URL. For loopback Tempo, use `http://127.0.0.1:4319/v1/traces`. A URL whose path is `/` is posted to `/v1/traces`.

### Tests

```sh
pnpm test
pnpm smoke
```

`pnpm test` runs the `test` script in [`package.json`](package.json): each workspace package's tests, then the repository checks named in that script.

`pnpm smoke` runs `@tracefleet/telemetry` and prints JSON. With no `SENTRY_DSN`, `sentry.enabled` is `false`. See [Sentry](#sentry).

## 90-second demo

https://github.com/user-attachments/assets/05cc6208-b41b-434c-89df-9729596e3124

It shows the milestone 1 nested chief-of-staff to worker replay (trace `c00182b3d004fe45633de82a97d9b21e`).

Repository copy: [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4).

## Replay

[`packages/otel-spine/test/replay.test.js`](packages/otel-spine/test/replay.test.js) locks this chain:

`invoke_agent chief-of-staff` > `subagent worker` > `invoke_agent worker` > `chat grok-4.7` > `execute_tool run_terminal_command`

[`packages/otel-spine/src/replay.js`](packages/otel-spine/src/replay.js) opens `invoke_agent chief-of-staff` and a child span `subagent worker`. It passes that child in `TRACEPARENT` (`00-<32 hex>-<16 hex>-<2 hex>`) and `TRACESTATE` (`tracefleet=delegator:chief-of-staff`), then runs the worker under that parent. The worker opens `invoke_agent worker`. Parsing lives in [`packages/otel-spine/src/traceparent.js`](packages/otel-spine/src/traceparent.js).

[`packages/otel-spine/src/attach.js`](packages/otel-spine/src/attach.js) sorts `grok_code.*` records by `sequence` and attaches them to the worker tree. `session_start`, `model_switched`, and `session_end` stay on the agent span. `user_prompt`, `api_request`, `turn_completed`, and `assistant_response` open or extend a `chat` span. `tool_decision` and `tool_result` open or extend an `execute_tool` span under that chat span. Token counts from `grok_code.api_request` are summed onto `gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens`.

[`packages/otel-spine/src/identity.js`](packages/otel-spine/src/identity.js) drops identity keys before export. [`packages/otel-spine/src/export.js`](packages/otel-spine/src/export.js) writes one JSON object per line.

```mermaid
flowchart TD
  fixture["Scrubbed Grok 1.0.100 log fixture"] --> replay["pnpm replay"]
  replay --> chief["agent span: chief-of-staff"]
  chief --> delegation["subagent span: worker"]
  delegation --> env["TRACEPARENT and TRACESTATE"]
  env --> worker["agent span: worker"]
  worker --> llm["chat span"]
  llm --> tool["execute_tool span"]
  replay --> jsonl["spans.jsonl mode 0600 under the system temp directory"]
  replay --> otlp["OTLP HTTP only when TRACEFLEET_OTLP_ENDPOINT is set"]
```

Span names and the attributes `gen_ai.operation.name`, `gen_ai.agent.name`, `gen_ai.request.model`, `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.usage.input_tokens`, and `gen_ai.usage.output_tokens` follow the GenAI semantic conventions. Delegation and session fields on the spans are `tracefleet.delegated_to`, `tracefleet.delegated_by`, `tracefleet.session.id`, and `tracefleet.prompt.id`.

## Local Grafana and Tempo

Grafana and Tempo are optional and bind to loopback. The binaries are not in this repository. [`ops/observability/tempo/tempo.yaml`](ops/observability/tempo/tempo.yaml) is a Tempo 3.1.1 config. The milestone 1 recording used Grafana 13.3.2 and Tempo 3.1.1. [`ops/bin/tracefleet-observability`](ops/bin/tracefleet-observability) does not pin those package versions.

The script requires `grafana` and `tempo` on `PATH`. If either is missing, it exits 1 and prints `install with: sudo pacman -S --needed grafana tempo`. `GRAFANA_HOMEPATH` defaults to `/usr/share/grafana`. The script starts `grafana server` with [`ops/observability/grafana/grafana.ini`](ops/observability/grafana/grafana.ini) and Tempo with `ops/observability/tempo/tempo.yaml` plus `-config.expand-env=true`.

```sh
ops/bin/tracefleet-observability up
ops/bin/tracefleet-observability down
```

`up --foreground` leaves the processes attached to the terminal until Ctrl-C. If a process does not stay up, `up` stops the processes it already launched and removes their pid files.

State, logs, plugins, and Tempo blocks go to `${TRACEFLEET_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet}`.

Grafana listens on http://127.0.0.1:3001 with anonymous access and the Viewer role. A successful `up` prints:

```text
http://127.0.0.1:3001/d/tracefleet-replay/tracefleet-replay
```

Tempo HTTP is http://127.0.0.1:3200. gRPC is 127.0.0.1:9095. OTLP HTTP is 127.0.0.1:4319. Port 4318 stays unused.

[`ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json`](ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json) sets the Trace ID box to `c00182b3d004fe45633de82a97d9b21e`. Its text panel records that run: five spans, root duration 8148ms, from a headless grok run on 2026-12-06. Tempo stays empty until a client posts spans. This repository does not include that run's `spans.jsonl`.

Post the directory `pnpm replay` wrote. The argument is the directory that contains `spans.jsonl`. The default endpoint is `http://127.0.0.1:4319`:

```sh
node packages/otel-spine/demo/load-spans.mjs /path/to/dir
```

In the dashboard Trace ID box, enter the trace id that `pnpm replay` printed.

### User services on a systemd machine

The units under [`ops/systemd/`](ops/systemd/) are user units. They expect this checkout at `~/code/tracefleet`, the same path as [`ops/systemd/noodle-tracefleet.service`](ops/systemd/noodle-tracefleet.service). State goes to `%S/tracefleet` (`$XDG_STATE_HOME/tracefleet`, or `~/.local/state/tracefleet`). They listen on loopback only.

| Unit | Process |
| --- | --- |
| `tracefleet-tempo.service` | `/usr/bin/tempo` with `ops/observability/tempo/tempo.yaml` and `-config.expand-env=true`. SIGTERM, then up to 330s before SIGKILL. That covers Tempo's 5m live-store flush cap plus the 30s server shutdown. |
| `tracefleet-grafana.service` | `grafana server --homepath /usr/share/grafana` with `ops/observability/grafana/grafana.ini` on `127.0.0.1:3001`. |
| `tracefleet-live.service` | `mise exec -- pnpm live` from the repo, `TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces`, listen `127.0.0.1:8790`. Starts after Tempo. SIGTERM goes to the whole cgroup so the Node process can flush. The server is `packages/otel-spine/demo/live.mjs`. |
| `tracefleet-observability.target` | Starts the three units. Stopping the target stops them. |

`pnpm live` arrives with [pull request #10](https://github.com/Trace-Fleet/tracefleet/pull/10). Enable `tracefleet-live.service` only on a checkout that already has `packages/otel-spine/demo/live.mjs`.

[`ops/bin/install-observability-units`](ops/bin/install-observability-units) links the four files into `~/.config/systemd/user` and runs `systemctl --user daemon-reload`. With no flag it stops there and prints the enable command. `--enable` enables them. `--now` enables and starts them. `--uninstall` disables, stops, and removes the links. A second run of any of those ends in the same state.

The system units `tempo.service` and `grafana.service` stay disabled. These user units leave `noodle-tracefleet.service` as it is. `systemctl --user stop noodle-tracefleet.service` still drains noodle, and port 3000 stays noodle's.

On the il00k checkout at `~/code/tracefleet`, after `grafana` and `tempo` are installed from Arch and this repo is current:

```sh
ops/bin/install-observability-units
systemctl --user enable --now tracefleet-tempo.service tracefleet-grafana.service
curl -fsS http://127.0.0.1:3001/api/health
curl -fsS http://127.0.0.1:3200/ready
```

After pull request #10 is in that checkout:

```sh
systemctl --user enable --now tracefleet-live.service tracefleet-observability.target
curl -fsS http://127.0.0.1:8790/
body=$(curl -fsS -X POST http://127.0.0.1:8790/runs \
  -H 'content-type: application/json' \
  -d '{"prompt":"reply with exactly: done","backend":"fixture"}')
id=$(printf '%s\n' "$body" | jq -r .traceId)
```

Wait until that fixture run finishes (the page at `http://127.0.0.1:8790/` shows the same chain as `pnpm replay`), then count spans:

```sh
curl -fsS -H 'Accept: application/json' "http://127.0.0.1:3200/api/traces/${id}" \
  | jq '[
      (.batches // .resourceSpans // .trace.batches // .trace.resourceSpans // [])[]
      | (.scopeSpans // .instrumentationLibrarySpans // [])[]
      | (.spans // [])[]
    ] | length'
```

A finished fixture run has 5 spans. Query again if the first response is empty; the live store is queried with the rest of the trace.

Stop and roll back with:

```sh
systemctl --user stop tracefleet-observability.target
ops/bin/install-observability-units --uninstall
```

Uninstall leaves files under `${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet`. Remove `tempo/` and `grafana/` there to drop this stack's data. Leave `runs/` in place.

## Sentry

`@tracefleet/telemetry` calls `Sentry.init` when `SENTRY_DSN` is set. Copy [`.env.example`](.env.example) to `.env` and set the DSN. `.env` is gitignored. With no DSN, Sentry stays disabled.

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/otel-spine` | Replay spine. No npm runtime dependencies. |
| `packages/telemetry` | Sentry init. Depends on `@sentry/node`. |
| `ops/bin/tracefleet-observability` | Starts and stops loopback Grafana and Tempo in the foreground or background. |
| `ops/bin/install-observability-units` | Links the user units into `~/.config/systemd/user`. Does not enable them. |
| `ops/systemd/` | User units for Tempo, Grafana, the live demo, and noodle. |
| `ops/observability` | Grafana and Tempo configs. The binaries are not in this repository. |

## Evidence

Milestone 1 facts are in [docs/evidence/milestone-1.md](docs/evidence/milestone-1.md). Unreleased changes are in [CHANGELOG.md](CHANGELOG.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and feature requests use [GitHub issues](https://github.com/Trace-Fleet/tracefleet/issues). The conduct policy is [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Support scope is [SUPPORT.md](SUPPORT.md).

Roadmap and status are tracked on the [Tracefleet project board](https://github.com/orgs/Trace-Fleet/projects/1).

## Security

See [SECURITY.md](SECURITY.md). `pnpm replay` does not open a listen socket. Do not commit secrets or identity attributes.

## License

[MIT](LICENSE). The copyright line is `Copyright (c) 2026 Trace Fleet`.

Copied files keep their upstream notices in [NOTICE.md](NOTICE.md).
