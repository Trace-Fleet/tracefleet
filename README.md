# tracefleet

Tracefleet is an OpenTelemetry decision-replay layer for multi-agent fleets on the [pstack](https://github.com/cursor/plugins/tree/main/pstack) stack. `packages/otel-spine` records a chief-of-staff span, propagates [W3C Trace Context](https://www.w3.org/TR/trace-context/) to a worker, and attaches GenAI semantic-convention spans for the worker's model and tool calls. The spine was written in this repository. It is not derived from another OpenTelemetry kit.

Status is pre-1.0. Workspace packages are version `0.0.0`. There is no release tag. The roadmap and standing rules are in [HANDOFF.md](HANDOFF.md). Git is the only source of truth: no Neon, Mem0, or other external memory store ([HANDOFF.md](HANDOFF.md)).

## Milestone 1

Milestone 1 is the nested chief-of-staff to worker replay. [HANDOFF.md](HANDOFF.md) names the target as a 90-second replay. The recording is in the repository at [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4).

### 90-second demo

https://github.com/user-attachments/assets/05cc6208-b41b-434c-89df-9729596e3124

[90-second demo](docs/demos/tracefleet-demo-90s.mp4): the milestone 1 nested chief-of-staff to worker replay, trace `c00182b3d004fe45633de82a97d9b21e`, 90.2 s, 1280x720.

On `main`, `pnpm replay` prints five spans that share one trace id. [packages/otel-spine/test/replay.test.js](packages/otel-spine/test/replay.test.js) locks the chain:

`invoke_agent chief-of-staff` > `subagent worker` > `invoke_agent worker` > `chat grok-4.7` > `execute_tool run_terminal_command`

The handoff between those processes is a W3C `traceparent` (`00-<32 hex>-<16 hex>-<2 hex>`) plus `tracestate`. See [packages/otel-spine/src/traceparent.js](packages/otel-spine/src/traceparent.js).

[ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json](ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json) pins one captured run. Its description calls the demo a 90-second nested replay. The trace id is `c00182b3d004fe45633de82a97d9b21e`. The panel lists the same five span names and a root duration of 8148ms, from a headless grok run on 2026-12-06.

The merges, that trace, the recording checksum, and the kill-switch retest are in [docs/evidence/milestone-1.md](docs/evidence/milestone-1.md).

## How the spine works

`packages/otel-spine` does not read a trace id from the Grok log fixture. Those records have empty trace and span ids, so [replay.js](packages/otel-spine/src/replay.js) creates the trace.

`replayRecords` opens an agent span named `invoke_agent chief-of-staff` and a child span named `subagent worker`. It puts that child into `TRACEPARENT` and `TRACESTATE` (`tracefleet=delegator:chief-of-staff`, plus a worker ordinal) and runs the worker under that parent. The worker opens `invoke_agent worker`.

[attach.js](packages/otel-spine/src/attach.js) sorts `grok_code.*` records by `event.sequence` and hangs them on the worker tree. `session_start`, `model_switched`, and `session_end` stay on the agent span. `user_prompt`, `api_request`, `turn_completed`, and `assistant_response` open or extend a `chat` span. `tool_decision` and `tool_result` open or extend an `execute_tool` span under that chat span. Token counts from `grok_code.api_request` are summed onto `gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens`.

[identity.js](packages/otel-spine/src/identity.js) drops three identity keys, built there with `join` so the dotted names are not stored as literals, before a span is written. [export.js](packages/otel-spine/src/export.js) writes one JSON object per line to a new file, mode `0600`, under the system temp directory. It posts OTLP JSON only when `TRACEFLEET_OTLP_ENDPOINT` is an `http` or `https` URL. The replay does not call a model.

## Architecture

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

Span names and `gen_ai.operation.name`, `gen_ai.agent.name`, `gen_ai.request.model`, `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.usage.input_tokens`, and `gen_ai.usage.output_tokens` follow the [OpenTelemetry GenAI semantic conventions](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/). Delegation and session fields on the spans are `tracefleet.delegated_to`, `tracefleet.delegated_by`, `tracefleet.session.id`, and `tracefleet.prompt.id`.

## Quickstart

`mise.toml` pins Node 26.14.0 and pnpm 12.26.0. From the repository root:

```sh
pnpm install
pnpm replay
```

`pnpm replay` runs `packages/otel-spine/src/replay.js`. It prints the span chain, the trace id, the tree, and the JSONL path. `pnpm test` runs the workspace tests and the repo checks. `pnpm smoke` reports whether Sentry is enabled.

## Toolchain
- `mise install` pins node 26.14.0 and pnpm 12.26.0 (see `mise.toml`).
- `pnpm install`, then `pnpm test` and `pnpm smoke`.

## Sentry
`@tracefleet/telemetry` calls `Sentry.init` from `SENTRY_DSN`. Copy `.env.example` to `.env`
and set the DSN. With no DSN, Sentry stays disabled and `pnpm smoke` reports `enabled: false`.

## Trace replay
`pnpm replay` builds a chief-of-staff to worker trace from the scrubbed Grok 1.0.100 log fixture and prints the span tree. It writes a local JSONL file under the system temp directory. It does not call a model. OTLP export stays off unless `TRACEFLEET_OTLP_ENDPOINT` is set to a full traces URL such as `http://127.0.0.1:4318/v1/traces`.

## Local Grafana and Tempo

Grafana 13.3.2 and Tempo 3.1.1 from Arch extra, as user processes, loopback only. The binaries are not vendored and there is no systemd unit. The il00k check rendered trace `c00182b3d004fe45633de82a97d9b21e` (five spans, root duration 8148ms).

```sh
sudo pacman -S --needed grafana tempo
ops/bin/tracefleet-observability up
ops/bin/tracefleet-observability down
```

`up --foreground` keeps the processes attached to the terminal until Ctrl-C. If a later start does not stay up, that `up` stops every process it already launched and removes the pidfile.

The packaged `/etc/tempo/config.yml` is a Tempo 2.x config and will not start Tempo 3.1.1. The script passes `ops/observability/tempo/tempo.yaml` with `-config.expand-env=true`.

Runtime data, logs, plugins, and Tempo blocks go to `${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet`. When `XDG_STATE_HOME` is unset, the script uses `$HOME/.local/state`. `TRACEFLEET_STATE_DIR` overrides that directory. `GRAFANA_HOMEPATH` defaults to `/usr/share/grafana`.

Grafana listens on http://127.0.0.1:3001 as an anonymous Viewer. Dashboard: http://127.0.0.1:3001/d/tracefleet-replay

Tempo HTTP is http://127.0.0.1:3200, gRPC is 127.0.0.1:9095, and OTLP HTTP is 127.0.0.1:4318.

Load a trace from a directory that contains `spans.jsonl`:

```sh
node packages/otel-spine/demo/load-spans.mjs /path/to/dir
```

That posts the spans to `http://127.0.0.1:4318`. The dashboard Trace ID box defaults to `c00182b3d004fe45633de82a97d9b21e`.

`node packages/otel-spine/demo/live-demo.mjs` runs `grok` and writes a new capture under the state directory. Stop Tempo first: the capture binds 127.0.0.1:4318 itself.

## alias-sync
`apps/alias-sync` compares the repo master list (`apps/alias-sync/aliases.master`) against
the live shell aliases and reports drift. It never writes rc files.
`alias-sync diff` exits 0 when in sync and 1 when there is drift. See [apps/alias-sync/README.md](apps/alias-sync/README.md).

## Stop

On `main`, the user unit is [ops/systemd/noodle-tracefleet.service](ops/systemd/noodle-tracefleet.service). Its `ExecStart` line is `/usr/bin/mise exec -C %h/code/tracefleet -- noodle start`.

```sh
systemctl --user stop noodle-tracefleet.service
```

That sends `SIGTERM` to the `noodle start` process. `ExecStopPost` closes `http://localhost:3000` only when `SERVICE_RESULT` is `success`.

The clean stop is [draft #4](https://github.com/Trace-Fleet/tracefleet/pull/4), not `main`. That pull request inserts `ops/bin/noodle-tracefleet` as the main process, with `KillMode=mixed`, `KillSignal=SIGTERM`, and `TimeoutStopSec=90`. On `SIGTERM` the wrapper appends `stop-all` and `drain` to `.noodle/control.ndjson` and waits for noodle to finish the in-flight cycle and exit 0. The unit sets `Environment=NOODLE_NO_BROWSER=1` so noodle does not start dashboard Chrome inside the unit cgroup. The draft's checks keep `.noodle` state in place across that stop.

## Evidence

Git is the only source of truth. A claim in a change should point at something a reviewer can open: a command and its output, a version pin, a pull request, a file in git, or the dashboard file linked above. The replay recording is in git at [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4). Milestone 1 facts are in [docs/evidence/milestone-1.md](docs/evidence/milestone-1.md).

The merge gate is in [CONTRIBUTING.md](CONTRIBUTING.md). Immediately before marking a pull request ready or merging it, on that exact head: checks are green, unresolved Bugbot threads are empty, and open code-scanning alerts are empty.

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/otel-spine` | Replay spine. No npm runtime dependencies. |
| `packages/telemetry` | Sentry init. Depends on `@sentry/node`. |
| `apps/alias-sync` | Report-only alias diff. |
| `ops/bin`, `ops/systemd` | Browser shim, observability run script, and the noodle user service. |
| `ops/observability` | Loopback Grafana and Tempo configs. The binaries are not vendored. |
| `adapters` | Noodle backlog scripts. Two match noodle 0.1.5; see [NOTICE.md](NOTICE.md). |
| `.agents/skills` | Skill files. Most match `potetos-for-everyone` 0.1.0 or brainmaxxing `ec4d8e4`. |
| `brain` | Notes vault. Principle notes match brainmaxxing except `brain/index.md`. |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and feature requests use the issue templates. Vulnerabilities go through [GitHub Security Advisories](https://github.com/Trace-Fleet/tracefleet/security/advisories/new), not a public issue.

## Security

See [SECURITY.md](SECURITY.md). The replay path does not open a listen socket. OTLP export stays off unless you set an endpoint. Do not commit secrets or identity attributes.

## License

[MIT](LICENSE). The copyright line is `Copyright (c) 2026 Trace Fleet`.

Copied skill files, brain notes, and two noodle adapter scripts keep their upstream MIT notices in [NOTICE.md](NOTICE.md). Dependency licenses are listed there too.

## Acknowledgements

[NOTICE.md](NOTICE.md) separates code that was copied from ideas that were not. `agent-otel-kit` and `hermes-otel` are prior art only. No code from either repository is in this tree.
