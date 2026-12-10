# Live page

The live page is the form on port 8790. A user types a prompt, presses Run, and watches the span tree for that run.

## Sub-features

- `page-open` shows the live demo and the active backend.
- `page-run` starts a fixture run from the form.
- `page-tree` shows the same chain as `pnpm replay` while the run proceeds.

## How to get to it (user POV)

- Open `http://127.0.0.1:8790/`.
- Choose backend `fixture` when `grok` is selected.
- Type `reply with exactly: done` and press Run.

## Driving it with verify-live-demo

Preconditions:

- Doctor reports `live=up`.
- The page was served by this run's `pnpm live`, or by the tracefleet user unit, on port 8790.

- **Open the page.** `GET http://127.0.0.1:8790/` returns the HTML form. `GET http://127.0.0.1:8790/health` returns backend `fixture` or `grok` and port 8790.
- **Run from the API the form uses.** `node .cursor/skills/verify-live-demo/scripts/check.mjs` POSTs the fixture body to `/runs`. The page and that POST share one server and one active run.
- **Proof.** The evidence tree matches the chain on the page: `invoke_agent chief-of-staff`, `subagent worker`, `invoke_agent worker`, `chat grok-4.7`, `execute_tool run_terminal_command`.

## Gotchas

- `grok` is the selected backend when the `grok` executable is on `PATH`. The milestone-1 check forces `backend` `fixture` in the POST body so the page selection does not matter.
- The form and the checker share one active run. Driving both at once returns HTTP 409.
- Provider degradation, the incident file, and the Grafana window link are on the server and are not part of this path.
- `--trace` does not open the page and does not prove this feature.
