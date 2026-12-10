---
name: verify-live-demo
description: >-
  Drive the tracefleet live demo the way a user does: POST a fixture run to
  127.0.0.1:8790, poll Tempo at 127.0.0.1:3200, and record the five-span
  chief-of-staff tree plus a tracefleet.prov.relation=used link.
  Use before claiming the milestone-1 replay is in Tempo, and for PR evidence.
---

# Verify live demo

Surface: the loopback live demo (`pnpm live`, `packages/otel-spine/demo/live.mjs`) and the Tempo trace it exports. The page is `http://127.0.0.1:8790/`. Grafana is `http://127.0.0.1:3001`. Tempo's query API is `http://127.0.0.1:3200`.

One check replaces the scattered curl, wait, and dashboard steps in the README and [docs/evidence/milestone-1.md](../../../docs/evidence/milestone-1.md). Alias-sync stays on [verify-alias-sync](../../../.agents/skills/verify-alias-sync/SKILL.md).

Isolation: port 8790 is one shared demo. Do not start a second `pnpm live` when doctor already reports `live=up`. One run is active at a time. A POST during a run returns HTTP 409. Do not drive an instance this run did not identify as the tracefleet live demo.

## Launch

From the repo root, start the existing stack, then the live page. Reuse these commands. Do not write a second launcher.

```sh
ops/bin/tracefleet-observability up
TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces TRACEFLEET_LIVE_PORT=8790 pnpm live
```

`ops/bin/tracefleet-observability up` starts loopback Grafana and Tempo and records the pids it owns. `pnpm live` is `node packages/otel-spine/demo/live.mjs`. Record that process's pid. The OTLP endpoint has to be set or the page never posts spans and Tempo stays empty.

Ready means doctor exits 0: the live health payload names backend `fixture` or `grok` on port 8790, Tempo's `/ready` is up, and Grafana's `/api/health` is up. A listening port is not enough. Grafana's health route does not mean the Tempo plugin is installed, and it does not mean a trace has been ingested.

On a systemd machine the same processes come from `ops/bin/install-observability-units` and the user units in the README. Use those units when they are already how this machine runs the stack. Do not enable them from a verification run that only needed a one-shot process.

## Doctor

Read-only. Run this first whenever anything looks off:

```sh
node .cursor/skills/verify-live-demo/scripts/check.mjs doctor
```

Stdout is three lines, `live`, `tempo`, and `grafana`, each `up` or `down` plus its URL. Exit 0 only when all three are up. `live=up` requires `GET http://127.0.0.1:8790/health` to return backend `fixture` or `grok` and port 8790.

## Drive

The user path is the live page: choose backend `fixture`, type `reply with exactly: done`, press Run. The harness POSTs that same body.

```sh
node .cursor/skills/verify-live-demo/scripts/check.mjs
```

The command POSTs `{"prompt":"reply with exactly: done","backend":"fixture"}` to `http://127.0.0.1:8790/runs`. HTTP 202 returns a 32-hex `traceId`. It then polls `GET http://127.0.0.1:3200/api/traces/<traceId>` with `Accept: application/json` every 250ms. The first request goes out immediately. It stops when the trace has at least 5 spans, or when 20 seconds have passed. The fixture's recorded gaps total about 7 seconds. The budget covers that plus Tempo ingest. There is no fixed sleep.

A passing trace has span count 5, one parent chain, and at least one link whose attribute `tracefleet.prov.relation` is `used`:

```text
invoke_agent chief-of-staff > subagent worker > invoke_agent worker > chat grok-4.7 > execute_tool run_terminal_command
```

The tree printer is `formatTree` from `packages/otel-spine/src/spans.js`. The Grafana URL is `grafanaTraceUrl` from `packages/otel-spine/demo/live-server.mjs`, the same link the live page shows. Exit 0 on PASS and non-zero on FAIL.

When this machine has no Tempo, do not pretend the live path ran. Record the fixture with the existing replay command and pass that file:

```sh
pnpm replay
node .cursor/skills/verify-live-demo/scripts/check.mjs --trace <jsonl path from the replay output>
```

`pnpm replay` runs `packages/otel-spine/src/replay.js` on `packages/otel-spine/test/fixtures/grok-1.0.100` and prints `jsonl=...`. `--trace` accepts that JSONL, a JSON array of those span rows, or a Tempo query body (`batches`, `resourceSpans`, or `{ "trace": { "resourceSpans": ... } }`, hex or base64 ids).

## Evidence

Stdout is the block below. The same block is written to `evidence.txt` (mode `0600`) under `TRACEFLEET_VERIFY_EVID`, or `/tmp/verify-live-demo/<UTC stamp>/` when that variable is unset. A fetched or loaded trace is also written there as `trace.json` (mode `0600`). Paste the block and the commit SHA into the PR.

```text
trace=<32 hex>
spans=<n>
used=<n>
tree:
<formatTree>
grafana=http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=<id>
result=PASS
```

`result=FAIL` adds one line per failed check. `span count <n>, expected 5` and `missing tracefleet.prov.relation=used link` are the two planted-trace failures. The tree is printed either way.

Proof standards: the live path exercises `POST /runs` and Tempo's query API, not an internal setter. Capture the trace id, the span count, the tree, the used-link count, and the Grafana URL together. `--trace` proves the checker against a saved trace. It does not prove that the live demo posted the run or that Tempo ingested it.

This checkout's proof used the stand-in. It ran `packages/otel-spine/src/replay.js` and `--trace` on that `spans.jsonl`. It did not start `ops/bin/tracefleet-observability`, did not run `pnpm live`, did not POST to 8790, and did not GET Tempo. Those steps stay unverified until a run on a machine with the stack.

## Cleanup

Stop only processes this run started. If this run called `ops/bin/tracefleet-observability up`, stop it with `ops/bin/tracefleet-observability down`. If this run started `pnpm live`, signal that recorded pid. Do not kill by process name. Do not delete Tempo blocks, Grafana data, or `/tmp/verify-live-demo`. Evidence stays after cleanup.

## Helpers

`node .cursor/skills/verify-live-demo/scripts/check.mjs doctor`

`node .cursor/skills/verify-live-demo/scripts/check.mjs`

`node .cursor/skills/verify-live-demo/scripts/check.mjs --trace <file>`

Unknown arguments exit 2 and print `usage: check.mjs [doctor | --trace <file>]`.

Keep the map honest with [maintain-verification-skill](../../../.agents/skills/maintain-verification-skill/SKILL.md) when the live demo or the Tempo response shape changes. The map is `features/`. A journey the running stack cannot satisfy fails, and the reason goes in that feature's Gotchas.
