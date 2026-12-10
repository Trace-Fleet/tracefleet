# Live demo verification map

This directory is the maintained source for verifying the milestone-1 live demo. Read the index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Repo root, with `pnpm replay` and `pnpm live` available.
- Live demo at `http://127.0.0.1:8790`, started with `TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces` and `TRACEFLEET_LIVE_PORT=8790`.
- Tempo query API at `http://127.0.0.1:3200`. Grafana at `http://127.0.0.1:3001`.
- `node .cursor/skills/verify-live-demo/scripts/check.mjs doctor` exits 0.
- Drive the instance this run started, or an instance doctor identifies as the tracefleet live demo. Do not start a second server on 8790.

## Driving conventions

- Start from the baseline unless a recipe names the recorded-trace stand-in.
- Treat every command as literal. Keep the POST body and flags unchanged.
- Run the check through `node .cursor/skills/verify-live-demo/scripts/check.mjs`.
- Stack start and stop go through `ops/bin/tracefleet-observability`. Replay goes through `pnpm replay`.
- Do not delete `/tmp/verify-live-demo` during cleanup.

## Proof and skip reporting

- Capture the POST, the Tempo trace, and the evidence block, not only a final dashboard screenshot.
- The evidence block includes the trace id, span count, used-link count, tree, Grafana URL, and PASS or FAIL.
- Record which feature file was driven.
- Report an unreachable path with the command and the unmet precondition.
- Do not report a skipped entry point as verified through `--trace`.

## Feature entry contract

Each feature file starts with an H1 and one paragraph, then exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-live-demo`, and `Gotchas`.

## Features

- [Fixture replay](./fixture-replay.md) posts the fixture prompt and checks the five-span tree and a used link in Tempo.
- [Grafana trace](./grafana-trace.md) opens that trace on the replay dashboard.
- [Live page](./live-page.md) runs the same prompt from the page at port 8790.
