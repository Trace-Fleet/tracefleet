# tracefleet

Tracefleet is an OpenTelemetry decision-replay layer for multi-agent fleets: it captures a chief-of-staff to worker agent run as a nested trace and replays it.

`packages/otel-spine` records a chief-of-staff span, propagates [W3C Trace Context](https://www.w3.org/TR/trace-context/) to a worker, and attaches [OpenTelemetry GenAI semantic-convention](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/) spans for the worker's model and tool calls. The spine is code in this repository. [NOTICE.md](NOTICE.md) records prior art and copied files. The fleet stack is [pstack](https://github.com/cursor/plugins/tree/main/pstack).

New here? Start with the [Quick start](docs/quick-start.md). For commands, troubleshooting, and the provider handoff, see [Help](docs/help.md). The [GitHub Wiki](https://github.com/Trace-Fleet/tracefleet/wiki) will hold the same guides after its first page is published.

Status is pre-1.0. Workspace packages are version `0.0.0`. There is no release tag.

## Run

### Prerequisites

[mise](https://mise.jdx.dev/) reads [`mise.toml`](mise.toml), which pins Node 26.15.0, pnpm 12.29.0, and noodle 0.1.5. [`package.json`](package.json) requires Node `>=26.15.0` and sets `packageManager` to `pnpm@12.29.0`.

```sh
mise install
```

### Install and replay

From the repository root:

```sh
pnpm install
pnpm replay
```

`pnpm replay` runs [`packages/otel-spine/src/replay.js`](packages/otel-spine/src/replay.js). It rebuilds the trace from the recorded fixture [`packages/otel-spine/test/fixtures/grok-1.0.106`](packages/otel-spine/test/fixtures/grok-1.0.106). Those records have empty trace and span ids, so the spine assigns ids. The counter in [`createIds`](packages/otel-spine/src/spans.js) starts at 1, and the command prints trace `00000000000000000000000000000001`. It does not call a model.

The command prints the span chain, that trace id, the tree, and `jsonl=<path>`. The file is mode `0600`, at `tracefleet-replay-*/spans.jsonl` under the system temp directory.

OTLP export stays off unless `TRACEFLEET_OTLP_ENDPOINT` is an `http` or `https` URL. For loopback Tempo, use `http://127.0.0.1:4319/v1/traces`. A URL whose path is `/` is posted to `/v1/traces`.

### Tests

```sh
pnpm test
pnpm smoke
```

`pnpm test` runs the `test` script in [`package.json`](package.json): each workspace package's tests, then the repository checks named in that script.

`pnpm smoke` runs `@tracefleet/telemetry` and prints JSON. It loads the repo-root `.env` when present. With no `SENTRY_DSN`, `sentry.enabled` is `false`. See [Sentry](#sentry).

GitHub Actions workflows under [`.github/workflows/`](.github/workflows/) cover otel-spine tests, ShellCheck, regression-test labeling, dependency review, CodeQL, Semgrep Community Edition (every PR including Dependabot, plus push/schedule full scans), and workflow lint (actionlint + zizmor). CodeQL keeps every `github/codeql-action/*` step on one SHA; [`.github/dependabot.yml`](.github/dependabot.yml) groups those updates together. Dependency updates come from GitHub Dependabot with a 7-day cooldown, see [CONTRIBUTING.md](CONTRIBUTING.md#dependency-updates). The Test workflow is not the full root `pnpm test`. The full list is in [CONTRIBUTING.md](CONTRIBUTING.md#ci-checks).

## 90-second demo

https://github.com/user-attachments/assets/05cc6208-b41b-434c-89df-9729596e3124

It shows the milestone 1 nested chief-of-staff to worker replay (trace `c00182b3d004fe45633de82a97d9b21e`).

Repository copy: [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4).

## Replay

[`packages/otel-spine/test/replay.test.js`](packages/otel-spine/test/replay.test.js) locks this chain:

`invoke_agent chief-of-staff` > `subagent worker` > `invoke_agent worker` > `chat grok-4.7` > `execute_tool run_terminal_command`

[`packages/otel-spine/src/replay.js`](packages/otel-spine/src/replay.js) opens `invoke_agent chief-of-staff` and a child span `subagent worker`. It passes that child in `TRACEPARENT` (`00-<32 hex>-<16 hex>-<2 hex>`) and `TRACESTATE` (`tracefleet=delegator:chief-of-staff`), then runs the worker under that parent. The worker opens `invoke_agent worker`. Parsing lives in [`packages/otel-spine/src/traceparent.js`](packages/otel-spine/src/traceparent.js).

When the chief-of-staff span is opened, replay and the live demo read the shared preferred-provider file described in [Preferred provider](#preferred-provider). An explicit caller choice wins, then a valid fresh file, then the existing default. The decision is recorded on that span.

[`packages/otel-spine/src/attach.js`](packages/otel-spine/src/attach.js) sorts `grok_code.*` records by `sequence` and attaches them to the worker tree. `session_start`, `model_switched`, and `session_end` stay on the agent span. `user_prompt`, `api_request`, `turn_completed`, and `assistant_response` open or extend a `chat` span. `tool_decision` and `tool_result` open or extend an `execute_tool` span under that chat span. Token counts from `grok_code.api_request` are summed onto `gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens`.

[`packages/otel-spine/src/identity.js`](packages/otel-spine/src/identity.js) drops identity keys before export. [`packages/otel-spine/src/export.js`](packages/otel-spine/src/export.js) writes one JSON object per line.

```mermaid
flowchart TD
  fixture["Scrubbed Grok 1.0.106 log fixture"] --> replay["pnpm replay"]
  replay --> chief["agent span: chief-of-staff"]
  chief --> delegation["subagent span: worker"]
  delegation --> env["TRACEPARENT and TRACESTATE"]
  env --> worker["agent span: worker"]
  worker --> llm["chat span"]
  llm --> tool["execute_tool span"]
  replay --> jsonl["spans.jsonl mode 0600 under the system temp directory"]
  replay --> otlp["OTLP HTTP only when TRACEFLEET_OTLP_ENDPOINT is set"]
```

Span names and the attributes `gen_ai.operation.name`, `gen_ai.agent.name`, `gen_ai.request.model`, `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.usage.input_tokens`, and `gen_ai.usage.output_tokens` follow the GenAI semantic conventions. Delegation and session fields on the spans are `tracefleet.delegated_to`, `tracefleet.delegated_by`, `tracefleet.session.id`, and `tracefleet.prompt.id`. `gen_ai.conversation.id` repeats `tracefleet.session.id`. A skill span also sets `gen_ai.skill.name` beside `tracefleet.skill.name`.

Spans carry a `links` array. A delegation span links to the tool and skill spans under it, and a tool span links to earlier tool spans in the same prompt. The link attribute `tracefleet.prov.relation` is `used`. Prompt and tool text are not copied onto the span. The attribute choice is written up in [docs/provenance-reframe.md](docs/provenance-reframe.md).

## Local Grafana and Tempo

Grafana and Tempo are optional and bind to loopback. The binaries are not in this repository. [`ops/observability/tempo/tempo.yaml`](ops/observability/tempo/tempo.yaml) is a Tempo 3.1.1 config. The milestone 1 recording used Grafana 13.3.2 and Tempo 3.1.1. [`ops/bin/tracefleet-observability`](ops/bin/tracefleet-observability) does not pin those package versions.

The script requires `grafana` and `tempo` on `PATH`. If either is missing, it exits 1 and prints `install with: sudo pacman -S --needed grafana tempo`. `GRAFANA_HOMEPATH` defaults to `/usr/share/grafana`. The script starts `grafana server` with [`ops/observability/grafana/grafana.ini`](ops/observability/grafana/grafana.ini) and Tempo with `ops/observability/tempo/tempo.yaml` plus `-config.expand-env=true`.

Grafana 13 does not ship the Tempo datasource. [`grafana.ini`](ops/observability/grafana/grafana.ini) keeps `preinstall_disabled = true`, so Grafana does not download catalog plugins on its own. Before Grafana starts, `up` and `tracefleet-grafana.service` run `ensure-plugin`. That installs the `tempo` plugin at the version in [`ops/observability/grafana/tempo-plugin.version`](ops/observability/grafana/tempo-plugin.version) (13.5.1) into a staging directory, and replaces `$TRACEFLEET_STATE/grafana/plugins/tempo` only after that copy matches. A failed install leaves the previous plugin in place. A second run leaves an installed 13.5.1 plugin untouched. `ensure-plugin` does not start Grafana. `up` restarts a Grafana process it already recorded after a replacement, then starts the server itself. The service runs `ensure-plugin` from `ExecStartPre` and starts Grafana only in `ExecStart`. The plugin's Grafana dependency is `>=12.3.0`, which covers the 13.3.2 package. The first install needs a network path to `https://grafana.com/api/plugins`.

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

Tempo HTTP is http://127.0.0.1:3200. gRPC is 127.0.0.1:9095. OTLP HTTP is 127.0.0.1:4319.

[`ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json`](ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json) sets the Trace ID box to `c00182b3d004fe45633de82a97d9b21e`. Its text panel records that run: five spans, root duration 8148ms, from a headless grok run on 2026-12-06. The traces panel sends that id with `queryType` `traceId`. The dashboard time range is `now-6h` to `now`, so a trace that just finished is inside the window. The December 6 sample id is outside that window until you widen the picker. Tempo stays empty until a client posts spans. This repository does not include that run's `spans.jsonl`.

`pnpm replay` and a live fixture run (`POST /runs` with `backend` `fixture`) shift the captured event times onto the run clock. Offsets between spans stay the same, and the parent links stay the same. The spans then fall in the dashboard's six-hour window.

Post the directory `pnpm replay` wrote. The argument is the directory that contains `spans.jsonl`. The default endpoint is `http://127.0.0.1:4319`:

```sh
node packages/otel-spine/demo/load-spans.mjs /path/to/dir
```

In the dashboard Trace ID box, enter the trace id that `pnpm replay` printed.

`node packages/otel-spine/demo/live-demo.mjs` is a one-shot `grok` capture. It receives Grok's OTLP logs on an ephemeral `127.0.0.1` port and posts the replay spans to `http://127.0.0.1:4319/v1/traces`.

## Live demo

`pnpm live` serves one HTML page on `127.0.0.1`. It prints `listening 127.0.0.1:<port>`. The first choice is port `8790`. If that port is taken, it binds another loopback port and prints that one.

Open the printed URL. The page shows the active backend. `grok` is selected when the `grok` executable is on `PATH`. Otherwise the backend is `fixture`. The form can switch the backend for the next run.

Type a prompt and press Run. The page opens a chief-of-staff span, hands the worker a W3C `traceparent`, and shows the span tree and the worker output as the run proceeds. Each Run is its own trace. The tree matches `pnpm replay`:

`invoke_agent chief-of-staff` > `subagent worker` > `invoke_agent worker` > `chat` > `execute_tool`

`fixture` replays `packages/otel-spine/test/fixtures/grok-1.0.106` and does not call a model. Event gaps follow that capture's timestamps (a single gap is capped at 10 seconds). `grok` spawns the CLI headless, the same way `live-demo.mjs` does, and streams its stdout. The log receiver binds `127.0.0.1` and `TRACEFLEET_LOG_PORT`, or an ephemeral port when that variable is unset. Tempo listens for OTLP HTTP on `127.0.0.1:4319`, so the page and Tempo can both stay up.

```sh
pnpm live
TRACEFLEET_LIVE_BACKEND=fixture pnpm live
TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces pnpm live
```

`TRACEFLEET_OTLP_ENDPOINT` must be a loopback `http` or `https` URL. Finished spans are written to `spans.jsonl` (mode `0600`) under the tracefleet state directory and posted to that URL. The page shows the trace id and `http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=<id>`.

Ctrl-C or SIGTERM cancels the worker process, ends spans that are still open with error status, and flushes the JSONL file. A span that already has status `ok` or `error` keeps that status. One run is active at a time. The fixture transcript is event names and tool results; the capture does not include assistant text. Grok's JSON stdout may arrive in one write at the end of the CLI process. Span rows still follow the OTLP log requests.

Closed spans stay in memory for `TRACEFLEET_LIVE_MEM_WINDOW_MS` milliseconds. The default is `28800000` (8 hours). A span that ended `8h - 1ms` ago stays. A span that ended `8h + 1ms` ago leaves memory. Open spans stay. A chat or tool span that has left memory stays in the grok session until the run finishes, so a later record with the same prompt or tool id updates that span and its parents. The page receives that update. Repeating the memory pass does not append the same row again. The clock is the server clock. Each span is appended to that run's `spans.jsonl` when it ends. Open spans are appended when a closed span leaves memory and again on shutdown. `finish()` rewrites the file to one row per span id. A process killed after a span has ended still has that span in the file. `GET /runs/<id>/spans?from=&to=&limit=&offset=` reads the file, keeps the latest row for each span id, and returns a page filtered by end time in milliseconds. When a span leaves memory, the page sets the boundary line for the selected run with `textContent` to the boundary time and the spilled count.

The page also watches chat spans for provider degradation. That watch, the Grafana window link, and the incident file are in this build. They are not part of the live demo path. A burst of upstream errors (HTTP 429 or 5xx, a connection reset, or an error status), repeated timeouts, or a chat span with no progress raises a banner. The banner names the provider, the reason, and the window. One failure, a tool error, or a 4xx other than 429 is marked as a likely local bug. The same pattern on several calls or runs is marked as likely provider degradation. The provider key is `gen_ai.provider.name`, then `gen_ai.system`, then a known model name. Known names are anthropic/claude, openai/codex, xai/grok, and google/gemini. Any other name is kept as its own provider. The live backends are grok and the fixture. Claude, Codex, and Gemini are classified when those attributes are present. They are not separate live backends.

Thresholds are `TRACEFLEET_DEGRADE_WINDOW_MS` (60000), `TRACEFLEET_DEGRADE_ERROR_BURST` (3), `TRACEFLEET_DEGRADE_TIMEOUT_MIN` (2), and `TRACEFLEET_DEGRADE_STALL_MS` (15000). `TRACEFLEET_DEGRADE` on a fixture run injects `timeout`, `error_burst`, `stall`, or `local` without calling a model.

A finding records the span event `tracefleet.provider.degraded` on the chat span and the chief-of-staff span. Attributes are `tracefleet.degradation.provider`, `.kind` (`timeout`, `error_burst`, or `stall`), `.classification` (`provider` or `local`), `.count`, `.window_ms`, and `.link`. The link opens `http://127.0.0.1:3001/d/tracefleet-replay` with `var-traceId` and `from`/`to` padded by `TRACEFLEET_DEGRADE_LINK_PAD_MS` (5000) around the flagged window. That dashboard has no span-id variable, so the span ids are not in the URL. The same incident is written to `incidents/<id>.json` (mode `0600`) under the run directory in the tracefleet state dir. The page can download that file from the loopback server. The route accepts only the run id and incident id for this process. Grafana stays on `127.0.0.1`, and there is no hosted share service.

## Preferred provider

The health panel writes a preferred-provider file when a person confirms Switch ([Trace-Fleet/tracefleet-health#7](https://github.com/Trace-Fleet/tracefleet-health/issues/7)). Tracefleet only reads that file. It does not write, delete, or repair it. A missing or ignored file leaves a run on its existing default. Reading the file does not fail the run.

Path, first match:

1. `TRACEFLEET_PREFERRED_PROVIDER_FILE` when that variable is set
2. `$XDG_STATE_HOME/tracefleet/preferred-provider.json`
3. `~/.local/state/tracefleet/preferred-provider.json`

The file is JSON with schema version 1:

```json
{"version": 1, "provider": "xai", "from": "openai", "setAt": "2026-12-17T20:10:00.000Z", "source": "health-panel", "reason": "Codex is failing; Grok is working normally."}
```

`provider` is `anthropic`, `xai`, `openai`, or `google`. `from` is the provider switched away from, or `null`. `setAt` is the ISO-8601 UTC confirmation time. `source` names who confirmed it. `reason` is short plain text.

A missing file means no preference. A `setAt` older than 24 hours is stale and is ignored. Invalid JSON, a version other than 1, or an unknown provider id is ignored.

Precedence:

1. An explicit caller choice: replay `provider`, live `--backend`, `TRACEFLEET_LIVE_BACKEND`, or the live run `backend` field
2. A valid fresh preferred-provider file
3. The existing default: replay uses `xai`; live uses `grok` when that executable is on `PATH`, otherwise `fixture`

Live maps a preferred `xai` to the `grok` backend when `grok` is on `PATH`. Other preferred providers map to `fixture`, because this build has no Claude, Codex, or Gemini worker. The live page Backend control is an explicit caller choice.

The chief-of-staff span records `tracefleet.preferred_provider` and `tracefleet.preferred_provider.source` when the file is honored. When the file is ignored, it records `tracefleet.preferred_provider.ignored` as `missing`, `stale`, or `invalid`. `tracefleet.provider` is the provider chosen for that run.

### User services on a systemd machine

The units under [`ops/systemd/`](ops/systemd/) are user units. They expect this checkout at `~/code/tracefleet`, the same path as [`ops/systemd/noodle-tracefleet.service`](ops/systemd/noodle-tracefleet.service). State goes to `%S/tracefleet` (`$XDG_STATE_HOME/tracefleet`, or `~/.local/state/tracefleet`). They listen on loopback only.

| Unit | Process |
| --- | --- |
| `tracefleet-tempo.service` | `/usr/bin/tempo` with `ops/observability/tempo/tempo.yaml` and `-config.expand-env=true`. SIGTERM, then up to 330s before SIGKILL. That covers Tempo's 5m live-store flush cap plus the 30s server shutdown. |
| `tracefleet-grafana.service` | `ensure-plugin`, then `grafana server --homepath /usr/share/grafana` with `ops/observability/grafana/grafana.ini` on `127.0.0.1:3001`. |
| `tracefleet-live.service` | `mise exec -- pnpm live` from the repo root. That is `node packages/otel-spine/demo/live.mjs`. `TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces` and `TRACEFLEET_LIVE_PORT=8790`. Starts after Tempo. SIGTERM goes to the whole cgroup so the Node process can flush. |
| `tracefleet-observability.target` | Starts the three units. Stopping the target stops them. |

[`ops/bin/install-observability-units`](ops/bin/install-observability-units) links the four files into `~/.config/systemd/user` and runs `systemctl --user daemon-reload`. With no flag it stops there and prints the enable commands. `--enable` enables them. `--now` enables and starts them. `--uninstall` disables and stops, then removes the links even if `systemctl` fails, and exits with `systemctl`'s status when that happens. A second run of any of those ends in the same state. `--uninstall` does not delete trace blocks, Grafana data, or the installed Tempo plugin under the state directory.

The system units `tempo.service` and `grafana.service` stay disabled. These user units leave `noodle-tracefleet.service` as it is. `systemctl --user stop noodle-tracefleet.service` still drains noodle, and port 3000 stays noodle's.

On the il00k checkout at `~/code/tracefleet`, after `grafana` and `tempo` are installed from Arch and this repo is current:

```sh
ops/bin/install-observability-units
systemctl --user enable --now tracefleet-tempo.service tracefleet-grafana.service
systemctl --user enable --now tracefleet-live.service tracefleet-observability.target
curl -fsS http://127.0.0.1:3001/api/health
curl -fsS http://127.0.0.1:3200/ready
curl -fsS http://127.0.0.1:8790/
body=$(curl -fsS -X POST http://127.0.0.1:8790/runs \
  -H 'content-type: application/json' \
  -d '{"prompt":"reply with exactly: done","backend":"fixture"}')
id=$(printf '%s\n' "$body" | jq -r .traceId)
```

`/api/health` only shows that Grafana is up. Wait until the fixture run finishes (the page at `http://127.0.0.1:8790/` shows the same chain as `pnpm replay`), then query the dashboard's stored target through Grafana:

```sh
ops/bin/tracefleet-observability verify "$id"
```

`verify` reads panel id 2 from `tracefleet-replay.json`, substitutes the trace id into that target, and `POST`s it to `http://127.0.0.1:3001/api/ds/query` with the dashboard time range (`now-6h` to `now`). A finished fixture run prints `spans=5`. If the Tempo plugin is missing, Grafana returns `Unable to find datasource plugin` and `verify` exits non-zero. A `traceql` target with a bare trace id returns `invalid TraceQL query` and fails the same way.

Stop and roll back with:

```sh
systemctl --user stop tracefleet-observability.target
ops/bin/install-observability-units --uninstall
```

Uninstall leaves files under `${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet`. Remove `tempo/` and `grafana/` there to drop this stack's data. Leave `runs/` in place.

## Sentry

`@tracefleet/telemetry` calls `Sentry.init` when `SENTRY_DSN` is set. Copy [`.env.example`](.env.example) to `.env` and set the DSN. `pnpm smoke` reads the repo-root `.env`. A variable already set in the shell wins over the same name in `.env`, including an empty one. `mise.toml` does not load `.env`, so `mise exec` keeps that order. `.env` is gitignored. With no DSN, Sentry stays disabled.

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/otel-spine` | Replay spine. No npm runtime dependencies. |
| `packages/telemetry` | Sentry init. Depends on `@sentry/node`. |
| `ops/bin/tracefleet-observability` | Starts and stops loopback Grafana and Tempo. Installs the pinned Tempo plugin. `verify` runs the dashboard's stored query. |
| `ops/bin/install-observability-units` | Links the user units into `~/.config/systemd/user`. Does not enable them. |
| `ops/systemd/` | User units for Tempo, Grafana, the live demo, and noodle. |
| `ops/observability` | Grafana and Tempo configs. The binaries are not in this repository. |

## Evidence

Milestone 1 facts are in [docs/evidence/milestone-1.md](docs/evidence/milestone-1.md). Unreleased changes are in [CHANGELOG.md](CHANGELOG.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and feature requests use [GitHub issues](https://github.com/Trace-Fleet/tracefleet/issues). The conduct policy is [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Support scope is [SUPPORT.md](SUPPORT.md).

Roadmap and status are tracked on the [Trace-Fleet project board](https://github.com/orgs/Trace-Fleet/projects/1).

## Security

See [SECURITY.md](SECURITY.md). `pnpm replay` does not open a listen socket. `pnpm live` listens on `127.0.0.1` only. OTLP export stays off unless you set an endpoint. Do not commit secrets or identity attributes.

## License

[MIT](LICENSE). The copyright line is `Copyright (c) 2026 Trace Fleet`.

Copied files keep their upstream notices in [NOTICE.md](NOTICE.md).
