# tracefleet

Tracefleet is an OpenTelemetry decision-replay layer for multi-agent fleets. `packages/otel-spine` records a chief-of-staff span, propagates [W3C Trace Context](https://www.w3.org/TR/trace-context/) to a worker, and attaches GenAI semantic-convention spans for the worker's model and tool calls. The spine was written in this repository. It is not derived from another OpenTelemetry kit.

Status is pre-1.0. Workspace packages are version `0.0.0`. Milestone 1 is the replay spine on `main`. There is no release tag. The roadmap and standing rules are in [HANDOFF.md](HANDOFF.md).

## Architecture

```mermaid
flowchart TD
  fixture["Scrubbed Grok 1.0.100 log fixture"] --> replay["pnpm replay"]
  replay --> chief["agent span: chief-of-staff"]
  chief --> delegation["subagent span: worker"]
  delegation --> env["TRACEPARENT and TRACESTATE"]
  env --> worker["agent span: worker"]
  worker --> llm["llm chat spans"]
  llm --> tool["tool spans"]
  replay --> jsonl["spans.jsonl mode 0600 under the system temp directory"]
  replay --> otlp["OTLP HTTP only when TRACEFLEET_OTLP_ENDPOINT is set"]
```

`replayRecords` opens the chief-of-staff span and a delegation span, then passes that parent to the worker through `TRACEPARENT`. `tracestate` carries `tracefleet=delegator:chief-of-staff` and a worker ordinal so a spawned process does not reuse span ids. The worker attaches scrubbed `grok_code` log records in `event.sequence` order. Agent records stay on the worker span. Prompt records become `chat` spans. Tool records become `execute_tool` spans under the chat span.

Span names and `gen_ai.operation.name`, `gen_ai.agent.name`, `gen_ai.request.model`, `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.usage.input_tokens`, and `gen_ai.usage.output_tokens` follow the [OpenTelemetry GenAI semantic conventions](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/). Delegation and session fields are `tracefleet.delegated_to`, `tracefleet.delegated_by`, `tracefleet.session.id`, and `tracefleet.prompt.id`. `publicAttributes` drops the account email, team identifier, and user identifier keys assembled in `packages/otel-spine/src/identity.js` before export.

The exporter writes one JSON object per line and creates the file with mode `0600`. It posts OTLP JSON only when `TRACEFLEET_OTLP_ENDPOINT` is set. The replay does not call a model.

## Quickstart

`mise.toml` pins Node 26.14.0 and pnpm 12.26.0. From the repository root:

```sh
pnpm install
pnpm replay
```

`pnpm replay` prints the span tree and the JSONL path. `pnpm test` runs the workspace tests and the repo checks. `pnpm smoke` reports whether Sentry is enabled.

## Toolchain
- `mise install` pins node 26.14.0 and pnpm 12.26.0 (see `mise.toml`).
- `pnpm install`, then `pnpm test` and `pnpm smoke`.

## Sentry
`@tracefleet/telemetry` calls `Sentry.init` from `SENTRY_DSN`. Copy `.env.example` to `.env`
and set the DSN. With no DSN, Sentry stays disabled and `pnpm smoke` reports `enabled: false`.

## Trace replay
`pnpm replay` builds a chief-of-staff to worker trace from the scrubbed Grok 1.0.100 log fixture and prints the span tree. It writes a local JSONL file under the system temp directory. It does not call a model. OTLP export stays off unless `TRACEFLEET_OTLP_ENDPOINT` is set to a full traces URL such as `http://127.0.0.1:4318/v1/traces`.

## alias-sync
`apps/alias-sync` compares the repo master list (`apps/alias-sync/aliases.master`) against
the live shell aliases and reports drift. It never writes rc files.
`alias-sync diff` exits 0 when in sync and 1 when there is drift. See [apps/alias-sync/README.md](apps/alias-sync/README.md).

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/otel-spine` | Replay spine. No npm runtime dependencies. |
| `packages/telemetry` | Sentry init. Depends on `@sentry/node`. |
| `apps/alias-sync` | Report-only alias diff. |
| `ops/bin`, `ops/systemd` | Browser shim and the noodle user service on `main`. |
| `adapters` | Noodle backlog scripts. Two match noodle 0.1.5; see [NOTICE.md](NOTICE.md). |
| `.agents/skills` | Skill files. Most match `potetos-for-everyone` 0.1.0 or brainmaxxing `ec4d8e4`. |
| `brain` | Notes vault. Principle notes match brainmaxxing except `brain/index.md`. |

## In progress

These drafts are not on `main`. Commands and paths below describe the pull requests, not the default branch.

[Draft #4](https://github.com/Trace-Fleet/tracefleet/pull/4) adds `ops/bin/noodle-tracefleet` and changes `ops/systemd/noodle-tracefleet.service`. On `main` the unit runs `mise exec -- noodle start` directly. The draft makes the wrapper the main process. On `SIGTERM` it appends `stop-all` and `drain` to `.noodle/control.ndjson` and waits. The unit sets `KillMode=mixed`, `KillSignal=SIGTERM`, `TimeoutStopSec=90`, and `Environment=NOODLE_NO_BROWSER=1`. A cycle that fails on its own still exits non-zero. `ExecStopPost` still closes `http://localhost:3000` only when `SERVICE_RESULT` is `success`.

[Draft #5](https://github.com/Trace-Fleet/tracefleet/pull/5) adds loopback Grafana and Grafana Tempo config under `ops/observability`, plus `ops/bin/tracefleet-observability`. Grafana is an anonymous Viewer on `127.0.0.1:3001`. Tempo HTTP is `127.0.0.1:3200`, gRPC is `127.0.0.1:9095`, and OTLP HTTP is `127.0.0.1:4318`. State goes under `${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet`. The binaries are not in this repository. `node packages/otel-spine/demo/load-spans.mjs` in that draft posts a `spans.jsonl` directory to the local OTLP port. The dashboard path in the draft is `http://127.0.0.1:3001/d/tracefleet-replay`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and feature requests use the issue templates. Vulnerabilities go through [GitHub Security Advisories](https://github.com/Trace-Fleet/tracefleet/security/advisories/new), not a public issue.

## Security

See [SECURITY.md](SECURITY.md). The replay path does not open a listen socket. OTLP export stays off unless you set an endpoint. Do not commit secrets or identity attributes.

## License

[MIT](LICENSE). The copyright line is `Copyright (c) 2026 Trace Fleet`.

Copied skill files, brain notes, and two noodle adapter scripts keep their upstream MIT notices in [NOTICE.md](NOTICE.md). Dependency licenses are listed there too.

## Acknowledgements

[NOTICE.md](NOTICE.md) separates code that was copied from ideas that were not. `agent-otel-kit` and `hermes-otel` are prior art only. No code from either repository is in this tree.
