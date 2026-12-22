Look up a command, fix a problem, or see how a provider choice in tracefleet-health reaches TraceFleet. To set up TraceFleet for the first time, follow the [Quick start](https://github.com/Trace-Fleet/tracefleet/wiki/Quick-Start).

## Command reference

Run these commands from the repository root.

### pnpm scripts

| Command | What it does |
| --- | --- |
| `pnpm replay` | Rebuilds the recorded fixture trace, and prints the span tree and the path of its `spans.jsonl`. |
| `pnpm live` | Serves the live page on `127.0.0.1:8790`, or on another free port if 8790 is taken. |
| `pnpm smoke` | Prints whether Sentry is enabled. With `SENTRY_DSN` set, it also sends a test message. |
| `pnpm test` | Runs every package's tests and the repository checks. |
| `pnpm check` | Runs each package's syntax check and tests. |

### Live page options

A flag wins over its environment variable. Pass flags directly, for example `pnpm live --backend fixture`.

| Flag | Variable | Value |
| --- | --- | --- |
| `--port` | `TRACEFLEET_LIVE_PORT` | Page port. The default is 8790. |
| `--backend` | `TRACEFLEET_LIVE_BACKEND` | `grok` or `fixture` |
| `--log-port` | `TRACEFLEET_LOG_PORT` | Grok log receiver port. The default is any free port. |
| `--fixture-gap-ms` | `TRACEFLEET_FIXTURE_GAP_MS` | Fixed delay between fixture events, up to 600000. The default follows the recording. |

### Display and accessibility settings

Press **Display & Accessibility** in the page header to open the settings panel. Each change applies at once. To close the panel, press Escape, click outside it, or move focus out of it. Escape returns focus to **Display & Accessibility**. **Reset to defaults** restores every setting.

| Setting | Values | Default |
| --- | --- | --- |
| **Theme** | Dark or Light | Dark |
| **Palette** | Theme default, Colorblind-safe, or High contrast | Theme default |
| **Text size** | Normal (100%), Large (115%), or Extra large (130%). Text and table spacing scale together. | Normal |
| **Stronger borders** | On or off. Borders on cards, tables, inputs, and badges become thicker and contrast more with the background. | Off |
| **Enhanced focus rings** | On or off. The keyboard focus ring becomes thicker. High contrast always uses the thicker ring. | Off |
| **Calm motion (reduce animation)** | On or off. Transitions stop. The page also stops them when your system asks for reduced motion. | Off |

Every status shows a symbol and a label next to its color: ✓ OK, ▲ Running, ✕ Error, ⊘ Cancelled, and ○ Idle. The page shows ○ Idle for an empty list and for a status that it does not recognize. Degradation flags show ⚠ Provider degradation or ◆ Likely local bug. The memory-window notice shows ◷ Memory window, and a rejected run shows ✕ Error.

Text and status labels meet WCAG AA contrast (4.5:1) in all six combinations of theme and palette. Input, select, and button borders, the focus ring, and the primary button meet 3:1. Colorblind-safe uses blue for OK, amber for Running, and purple for Cancelled. Error is vermilion on Dark and dark red on Light. The tests keep these colors apart under simulated protanopia, deuteranopia, and tritanopia, so no status depends on red against green.

The browser stores the settings in `localStorage` under the key `tracefleet.accessibility.v1`.

### Grafana, Tempo, and systemd

| Command | What it does |
| --- | --- |
| `ops/bin/tracefleet-observability up` | Starts Tempo, installs the pinned Grafana Tempo plugin if needed, then starts Grafana. Both run in the background. If the plugin install fails, `up` stops the Tempo process it started and exits. |
| `ops/bin/tracefleet-observability up --foreground` | Does the same, but stays attached to the terminal until Ctrl-C stops both. If both are already running, it returns immediately. |
| `ops/bin/tracefleet-observability down` | Stops the processes that `up` started. |
| `ops/bin/tracefleet-observability ensure-plugin` | Installs the Tempo plugin without starting Grafana. |
| `ops/bin/tracefleet-observability verify <trace-id>` | Runs the dashboard query for a trace and prints the span count. |
| `node packages/otel-spine/demo/load-spans.mjs <dir>` | Posts `<dir>/spans.jsonl` to Tempo. |
| `ops/bin/install-observability-units` | Links the user units and prints the commands that enable them. |
| `ops/bin/install-observability-units --enable` | Links and enables the units. |
| `ops/bin/install-observability-units --now` | Links, enables, and starts the units. |
| `ops/bin/install-observability-units --uninstall` | Stops, disables, and unlinks the units. Stored data stays. |

### Shared environment variables

| Variable | What it sets |
| --- | --- |
| `TRACEFLEET_OTLP_ENDPOINT` | Where finished spans are posted. Export is off when it is unset. `pnpm live` accepts only `127.0.0.1` or `localhost`. |
| `TRACEFLEET_STATE_DIR` | State directory for the live page, Grafana, and Tempo. The default is `$XDG_STATE_HOME/tracefleet`, or `~/.local/state/tracefleet`. The systemd Grafana and Tempo units always use the default. |
| `TRACEFLEET_PREFERRED_PROVIDER_FILE` | Path of the [preferred-provider file](#preferred-provider-handoff). |

## Troubleshooting

### pnpm or Node is missing, or has the wrong version

Run `mise install`. Then run `mise exec -- node --version`, which must print `v26.15.0`. If that works but `node --version` does not, activate mise in your shell or prefix commands with `mise exec --`.

### The live page is not on port 8790

Another process has the port. Use the address in the `listening 127.0.0.1:<port>` line. To find the other process, run `ss -ltnp | grep 8790`. If `tracefleet-live.service` holds the port, run `systemctl --user stop tracefleet-live.service`.

### `pnpm live` exits with an error

| Message | Fix |
| --- | --- |
| `backend must be grok or fixture` | Correct `--backend` or `TRACEFLEET_LIVE_BACKEND`. |
| `endpoint must not contain credentials` | Remove the user name and password from `TRACEFLEET_OTLP_ENDPOINT`. |
| `endpoint must be loopback: <url>` | Point `TRACEFLEET_OTLP_ENDPOINT` at `127.0.0.1` or `localhost`. |
| `refusing to write inside the repo: <path>` | Set `TRACEFLEET_STATE_DIR` to a directory outside this checkout. |

### `a run is already in progress`

The server runs one prompt at a time and answers `409` to a second one. Wait for the current run to finish.

### The backend is not the one you expected

Open `http://127.0.0.1:8790/health`. `backend` is the backend chosen at startup, and `grokOnPath` says whether the server found `grok`. `tracefleet-live.service` searches only `~/.local/bin`, `/usr/local/bin`, and `/usr/bin`. Then check the [selection order](#which-choice-wins).

### Display settings reset when you reload the page

The browser blocks `localStorage`, for example in some private windows. The page then uses the default settings on each load. Settings also belong to one origin, so a page on another port starts from the defaults.

### `grafana not found` or `tempo not found`

Install both binaries. On Arch Linux, run `sudo pacman -S --needed grafana tempo`. If the message is `grafana homepath <path> is missing`, set `GRAFANA_HOMEPATH` to the directory that holds Grafana's files.

### `tempo plugin <version> install failed`

The plugin comes from `grafana.com`. Check your network access, then run `ops/bin/tracefleet-observability ensure-plugin`.

### `tempo did not stay up` or `grafana did not stay up`

Read the log in the state directory: `tempo/tempo.log` or `grafana/logs/server.log`. A port that is already in use is one cause. Check ports 3001, 3200, 4319, and 9095 with `ss -ltnp`.

### Grafana opens but shows no trace

1. Confirm that `TRACEFLEET_OTLP_ENDPOINT` was set when you started `pnpm live`. A failed post prints no error.
2. Confirm that Tempo is ready with `curl -fsS http://127.0.0.1:3200/ready`.
3. Confirm that the dashboard's **Trace ID** box holds your trace id. Its default is a sample from 2026-12-06 that is not in your Tempo.
4. Confirm that the run is less than six hours old, or widen the time range.
5. Query the trace with `ops/bin/tracefleet-observability verify <trace-id>`. A finished fixture run prints `spans=5`.

To post a run that you did not export, pass the directory that holds its `spans.jsonl` to `load-spans.mjs`. Live runs are in `live/<run-id>/` in the state directory. The script prints `posted=<count>` even when Tempo is down, so confirm the result with `verify`.

### A systemd service does not start

Read its log with `journalctl --user -u tracefleet-live.service`, or use the Tempo or Grafana unit name. Confirm that the checkout is at `~/code/tracefleet`.

## Preferred-provider handoff

[tracefleet-health](https://github.com/Trace-Fleet/tracefleet-health) watches the providers. When you choose a different one there, it records your choice in a small JSON file. TraceFleet reads that file when a chief-of-staff run starts. The file is the only connection between the two.

1. You confirm **Switch** in the health panel, press **Use next** on the Fleet Health Board, or run `tracefleet-health switch --to <provider>`.
2. tracefleet-health writes the preferred-provider file.
3. TraceFleet reads the file, checks it, and uses the provider unless you chose one explicitly.
4. TraceFleet records the result on the chief-of-staff span.

TraceFleet never writes, repairs, or deletes the file. A missing or bad file does not fail a run.

### Where the file is

Both projects use the first path that applies:

1. `$TRACEFLEET_PREFERRED_PROVIDER_FILE`
2. `$XDG_STATE_HOME/tracefleet/preferred-provider.json`
3. `~/.local/state/tracefleet/preferred-provider.json`

`TRACEFLEET_STATE_DIR` does not move this file. If you set `TRACEFLEET_PREFERRED_PROVIDER_FILE`, set it for both projects.

### What the file holds

```json
{"version": 1, "provider": "xai", "from": "openai", "setAt": "2026-12-17T20:10:00.000Z", "source": "health-panel", "reason": "Codex is failing; Grok is working normally."}
```

| Field | Rule |
| --- | --- |
| `version` | Must be `1`. |
| `provider` | Must be `anthropic`, `xai`, `openai`, or `google`. |
| `from` | A provider id from the same list, or `null`. |
| `setAt` | Required. The time of the choice. After 24 hours, the choice is stale and TraceFleet ignores it. |
| `source`, `reason` | Optional text. |

### Which choice wins

1. An explicit choice: `--backend`, `TRACEFLEET_LIVE_BACKEND`, or the `backend` field of a run request.
2. A valid file that is at most 24 hours old.
3. The default. Replay uses `xai`. The live page uses `grok` when it is on `PATH`, and `fixture` otherwise.

The live page has only two backends. A preference for `xai` selects `grok` when it is on `PATH`. A preference for any other provider selects `fixture`, because this build has no worker for Claude, Codex, or Gemini.

The **Backend** control on the live page counts as an explicit choice, and the page sends it with every run. The preference sets that control's initial value when the server starts. If you switch providers later, restart `pnpm live` or change the control. A `POST /runs` request without `backend` reads the file again for each run, unless you set `--backend` or `TRACEFLEET_LIVE_BACKEND`.

### Check that a switch arrived

Run `pnpm replay`, then read the first span in the file that it names:

```sh
head -1 /path/to/spans.jsonl | jq .attributes
```

| Attribute | Meaning |
| --- | --- |
| `tracefleet.provider` | The provider chosen for this run. |
| `tracefleet.preferred_provider` | The provider in the file, when the file is valid and fresh. |
| `tracefleet.preferred_provider.source` | Where the choice was made, when the file says. |
| `tracefleet.preferred_provider.ignored` | Why the file was ignored: `missing`, `stale`, or `invalid`. |

An explicit choice can win over a valid file. In that case `tracefleet.preferred_provider` is still recorded.

To see the stored choice, run `tracefleet-health switch --show`. To return to the default, run `tracefleet-health switch --clear`. The [tracefleet-health guide](https://github.com/Trace-Fleet/tracefleet-health/blob/main/docs/preferred-provider.md) covers when a switch is allowed.

## Get more help

Search or open a [GitHub issue](https://github.com/Trace-Fleet/tracefleet/issues). Report vulnerabilities through the [security policy](https://github.com/Trace-Fleet/tracefleet/blob/main/SECURITY.md).
