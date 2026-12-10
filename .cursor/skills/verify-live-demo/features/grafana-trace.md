# Grafana trace

Grafana trace opens the run on the replay dashboard at port 3001, using the trace id the live demo just produced.

## Sub-features

- `grafana-open` opens the dashboard URL the live page prints.
- `grafana-query` runs the dashboard's stored trace query for that id.

## How to get to it (user POV)

- After Run, follow the trace link on `http://127.0.0.1:8790/`.
- Open `http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=<traceId>`.

## Driving it with verify-live-demo

Preconditions:

- Fixture replay has produced a trace id, or doctor reports Grafana and Tempo up and a known id is already in Tempo.
- The dashboard time range is the last 6 hours, which is the range committed in `ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json`.

- **Open the trace.** Read `grafana=` from the checker block. Open that URL. The waterfall shows the same five-span chain as the evidence tree.
- **Query the stored panel.** Run `ops/bin/tracefleet-observability verify <traceId>`. It posts panel 2 of `tracefleet-replay.json` to Grafana `/api/ds/query`. Stdout includes `spans=5` and the exit code is 0.
- **Proof.** The page shows the trace id, and `verify` prints `spans=5`. Keep the checker block. Do not replace it with the dashboard command.

## Gotchas

- `GET /api/health` only means Grafana answered. A missing Tempo plugin returns `Unable to find datasource plugin` and `verify` exits non-zero.
- A `traceql` target with a bare trace id returns `invalid TraceQL query` and fails the same way.
- The December 6 sample id in the dashboard text is outside the default 6 hour window until the picker is widened. A fixture run shifts spans onto the run clock so they fall inside that window.
- This feature is not verified by `--trace`. The checker prints the URL even when Grafana is down. Printing the URL is not opening it.
