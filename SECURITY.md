# Security policy

## Reporting

Report a vulnerability through a private [GitHub Security Advisory](https://github.com/Trace-Fleet/tracefleet/security/advisories/new) on `Trace-Fleet/tracefleet`. Do not open a public issue, and do not send secrets or identity attributes in the report. This repository does not publish a separate security email.

## What not to commit

Do not commit `.env`, DSNs, tokens, private keys, or identity attributes. `.env.example` has empty placeholders. `.env` is gitignored.

`packages/otel-spine` `publicAttributes` drops the account email, team identifier, and user identifier keys assembled in `packages/otel-spine/src/identity.js` from span attributes, events, and resource attributes before it writes JSONL or posts OTLP. `@tracefleet/telemetry` calls `Sentry.init` with `sendDefaultPii: false`. Sentry stays disabled when `SENTRY_DSN` is unset.

## Network defaults

`pnpm replay` does not listen. It writes `spans.jsonl` with mode `0600` under the system temp directory. OTLP export runs only when `TRACEFLEET_OTLP_ENDPOINT` is set to an `http` or `https` traces URL.

`pnpm live` listens on `127.0.0.1` and a free port (`8790`, or `TRACEFLEET_LIVE_PORT`, or another loopback port if that one is taken). The grok backend also listens on `127.0.0.1` for OTLP logs. That port is `TRACEFLEET_LOG_PORT`, or an ephemeral port when the variable is unset. A set `TRACEFLEET_OTLP_ENDPOINT` must be a loopback `http` or `https` URL. Live JSONL is mode `0600` under the tracefleet state directory, outside the repository.

`ops/bin/xdg-open` starts Chrome with remote debugging on `127.0.0.1` and port `9322`, unless `TRACEFLEET_CDP_PORT` or `TRACEFLEET_CDP_URL` is set. Any local process can connect to that port. The profile is not the everyday browser profile.

The noodle user unit on `main` does not set `DISPLAY` or `WAYLAND_DISPLAY`. It does not open a public listen socket of its own.

[#5](https://github.com/Trace-Fleet/tracefleet/pull/5) merged as `1047bc5` on 2026-12-07. `ops/observability/` is on `main`. Its Grafana and Tempo configs bind to `127.0.0.1` only. Those binaries are not part of this repository.

## Supported versions

There is no release tag. `main` is pre-1.0. Security fixes land on `main`.
