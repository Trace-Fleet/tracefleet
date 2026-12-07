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

## alias-sync
`apps/alias-sync` compares the repo master list (`apps/alias-sync/aliases.master`) against
il00k's live shell aliases and reports drift. It never writes rc files.
`alias-sync diff` exits 0 when in sync and 1 when there is drift. See [apps/alias-sync/README.md](apps/alias-sync/README.md).
