# Live demo

- `pnpm live` serves one loopback page (`8790`, or `TRACEFLEET_LIVE_PORT`, else a free port). Run sends a prompt. Each run is its own trace.
- The milestone-1 check is [`.cursor/skills/verify-live-demo`](../../.cursor/skills/verify-live-demo/SKILL.md). It posts the fixture prompt, polls Tempo at `127.0.0.1:3200`, and checks five spans plus a `tracefleet.prov.relation=used` link. `pnpm replay` JSONL is the stand-in when Tempo is down.
- The tree matches replay: chief-of-staff, subagent worker, worker, chat, execute_tool. The page follows span start and end over Server-Sent Events, plus worker output.
- Backend `grok` spawns the grok CLI. Its OTLP log port is `TRACEFLEET_LOG_PORT` or ephemeral.
- Backend `fixture` replays `packages/otel-spine/test/fixtures/grok-1.0.106` with that capture's gaps. It does not call a model. Default is `grok` when that executable is on `PATH`, otherwise `fixture`. An explicit `--backend`, `TRACEFLEET_LIVE_BACKEND`, or run `backend` wins. Otherwise a valid fresh preferred-provider file is honored. See [[codebase/preferred-provider]].
- `TRACEFLEET_OTLP_ENDPOINT` must pass `assertLoopback`. Finished spans go to state-dir JSONL (mode `0600`) and, when the endpoint is set, to that URL. The page links `http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=<id>`.
- SIGINT and SIGTERM cancel the worker process, mark open spans error, and flush JSONL. A span that already ended `ok` or `error` keeps that status. One run at a time. Runtime files stay outside the repo.
- `TRACEFLEET_LIVE_MEM_WINDOW_MS` defaults to 28800000. Closed spans older than that leave `run.spans`. Open spans stay. The grok session keeps those chat and tool spans until the run finishes, so a later record with the same prompt or tool id updates the same span. That update is published when the record arrives. `finish()` publishes the spans still in memory before it waits on the export flush, and does not publish spans that have already left memory. The spill dedupes, so the bounds timer does not append the same row again. The boundary line follows the selected run.
- A span is appended to `spans.jsonl` when it ends. Open spans are appended on eviction and on shutdown. `finish()` rewrites one row per span id. `GET /runs/<id>/spans` pages that file by `from`, `to`, `limit`, and `offset`.
- The page sets `#bounds` with `textContent` to the boundary time and the spilled count.
- Provider degradation, the Grafana window link, and the incident file are in the server. They are not part of the live demo path.
- `src/degrade.js` classifies chat timeouts, upstream error bursts (429/5xx, connection reset, chat error status), and stalls. One failure, a tool error, or a non-429 4xx is local. Repeated or cross-run upstream failures are provider degradation. Providers: anthropic/claude, openai/codex, xai/grok, google/gemini, otherwise the attribute text. Live backends are grok and fixture only.
- Thresholds: `TRACEFLEET_DEGRADE_WINDOW_MS` 60000, `TRACEFLEET_DEGRADE_ERROR_BURST` 3, `TRACEFLEET_DEGRADE_TIMEOUT_MIN` 2, `TRACEFLEET_DEGRADE_STALL_MS` 15000. `TRACEFLEET_DEGRADE=timeout|error_burst|stall|local` injects a fixture scenario.
- A finding adds span event `tracefleet.provider.degraded` and a loopback Grafana link (`var-traceId`, `from`, `to`, pad `TRACEFLEET_DEGRADE_LINK_PAD_MS` 5000). The dashboard has no span-id variable. `incidents/<id>.json` mode 0600 in the run state dir is the portable copy. The page downloads it only by run id and incident id.
- Display settings live in `demo/accessibility.mjs`, the only place that holds palette hex values. The page imports it from `GET /accessibility.mjs`, and `test/accessibility.test.js` imports the same file. `applySettings` writes the palette as CSS variables and `data-*` attributes on `<html>`. The browser stores settings in `localStorage` key `tracefleet.accessibility.v1`.
- A palette change must keep every `CONTRAST_PAIRS` entry at or above its minimum, and colorblind status colors at least deltaE 12 apart under simulated protanopia, deuteranopia, and tritanopia. A first draft of the colorblind palette passed contrast but showed running and error as almost the same color under protanopia (deltaE 1.7). Check separation, not only contrast.
- The server fills `<style id="a11y-defaults">` in `live.html` with `defaultStyle()`, so the page has the default palette before any script runs. A head module with `async blocking="render"` applies saved settings before first paint in Chromium. `test/live-page.test.js` drives headless Chrome over DevTools to check rendered cues, panel keys, focus, and paint order. It skips when no Chrome or Chromium is on `PATH`.

## Links
- [[index]]
- [[codebase/local-grafana-replay]]
- [[codebase/grok-native-otel]]
