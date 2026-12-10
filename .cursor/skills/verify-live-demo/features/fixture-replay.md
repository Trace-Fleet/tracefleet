# Fixture replay

Fixture replay posts one prompt through the live demo and leaves a five-span trace in Tempo: chief-of-staff, a subagent worker, the worker, chat, and one tool call, with a provenance link.

## Sub-features

- `fixture-post` sends the fixture prompt and returns a trace id.
- `fixture-tree` records five spans in one parent chain.
- `fixture-link` records at least one `tracefleet.prov.relation=used` link.

## How to get to it (user POV)

- Open `http://127.0.0.1:8790/`, choose backend `fixture`, type `reply with exactly: done`, and press Run.
- POST the same prompt to `http://127.0.0.1:8790/runs`.

## Driving it with verify-live-demo

Preconditions:

- Doctor exits 0.
- The live process was started with `TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces`.
- No run is already in progress.

- **Post the run.** Run `node .cursor/skills/verify-live-demo/scripts/check.mjs`. It POSTs `{"prompt":"reply with exactly: done","backend":"fixture"}` to `http://127.0.0.1:8790/runs`. The response is HTTP 202 and a 32-hex `traceId`.
- **Read the trace.** The same command polls `http://127.0.0.1:3200/api/traces/<traceId>` until 5 spans are present or 20 seconds pass.
- **Proof.** Exit code 0. Stdout has `spans=5`, `used=` of at least 1, the chain `invoke_agent chief-of-staff` / `subagent worker` / `invoke_agent worker` / `chat grok-4.7` / `execute_tool run_terminal_command`, `grafana=http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=<traceId>`, and `result=PASS`. `evidence.txt` matches that block.

## Gotchas

- A POST body without `prompt` returns HTTP 400 and `{"error":"bad request"}`. The checker always sends the prompt above.
- A POST while a run is active returns HTTP 409 and `{"error":"a run is already in progress"}`.
- The fixture gaps total about 7 seconds. Wait by polling. A fixed 9 second sleep can miss a slow ingest or hide a trace that arrived early.
- `--trace <file>` after `pnpm replay` checks a saved `spans.jsonl`. It does not POST and it does not read Tempo. A PASS there is not a PASS for this feature.
- `TRACEFLEET_LIVE_RUNS_URL` and `TRACEFLEET_TEMPO_URL` are used only when they are loopback `http` or `https` URLs. Leave them unset for the milestone-1 run. A test may set them so it does not bind port 8790 or 3200.
- Span text and a `tracefleet.prov.relation=used` attribute on the span itself do not count. The relation has to be on a span link.
