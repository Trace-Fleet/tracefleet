This guide takes you from a clone to a replayed trace, then to the live page. Grafana, Tempo, and the systemd units are optional.

For the command list, troubleshooting, and the provider handoff, see [Help](https://github.com/Trace-Fleet/tracefleet/wiki/Help).

## Prerequisites

| Tool | Version | Where it is set |
| --- | --- | --- |
| [mise](https://mise.jdx.dev/) | Not pinned | Reads [`mise.toml`](https://github.com/Trace-Fleet/tracefleet/blob/main/mise.toml) |
| Node | 26.15.0 | `mise.toml`. [`package.json`](https://github.com/Trace-Fleet/tracefleet/blob/main/package.json) requires `>=26.15.0`. |
| pnpm | 12.29.0 | `mise.toml`, and `packageManager` in `package.json` |

`mise.toml` also pins noodle 0.1.5. The steps in this guide do not use it.

## Install

```sh
git clone https://github.com/Trace-Fleet/tracefleet.git
cd tracefleet
mise install
pnpm install
```

If your shell does not activate mise, put `mise exec --` before each `pnpm` command, for example `mise exec -- pnpm install`.

## Replay the recorded run

```sh
pnpm replay
```

The command rebuilds a trace from a recorded fixture. It does not call a model or open a port. The output starts with this chain and trace id:

```text
invoke_agent chief-of-staff > subagent worker > invoke_agent worker > chat grok-4.7 > execute_tool run_terminal_command
trace=00000000000000000000000000000001
```

The last line is `jsonl=<path>`. That file holds the five spans, one JSON object per line.

## Open the live page

1. Start the server with the fixture backend, which does not call a model:

   ```sh
   TRACEFLEET_LIVE_BACKEND=fixture pnpm live
   ```

2. Read the address in the output. The port is 8790, or another free port if 8790 is taken:

   ```text
   listening 127.0.0.1:8790 backend=fixture log=<port>
   ```

3. Open <http://127.0.0.1:8790/>, or the port that the command printed.
4. Type a prompt and press **Run**. The page shows the same five-span chain as the replay.
5. Press Ctrl-C to stop the server.

Without `TRACEFLEET_LIVE_BACKEND`, `pnpm live` selects `grok` when the `grok` executable is on `PATH`. A `grok` run starts that CLI with your prompt. A fresh [preferred provider](https://github.com/Trace-Fleet/tracefleet/wiki/Help#preferred-provider-handoff) can change the selection.

To change the theme, the colors, the text size, the borders, the focus ring, or the motion, press **Display & Accessibility** in the page header. [Help](https://github.com/Trace-Fleet/tracefleet/wiki/Help#display-and-accessibility-settings) describes each setting.

## Optional: view traces in Grafana and Tempo

Install the `grafana` and `tempo` binaries first. On Arch Linux:

```sh
sudo pacman -S --needed grafana tempo
```

The script expects Grafana's files in `/usr/share/grafana`. Set `GRAFANA_HOMEPATH` if yours are elsewhere. The first start downloads the Grafana Tempo plugin, so it needs network access.

1. Start both services:

   ```sh
   ops/bin/tracefleet-observability up
   ```

2. Start the live page with export turned on. Without the endpoint, Tempo receives no spans:

   ```sh
   TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces TRACEFLEET_LIVE_BACKEND=fixture pnpm live
   ```

3. Run a prompt, then open the Grafana link that the page shows for that trace.
4. When you finish, stop Grafana and Tempo:

   ```sh
   ops/bin/tracefleet-observability down
   ```

## Optional: run as systemd user services

The units in [`ops/systemd/`](https://github.com/Trace-Fleet/tracefleet/tree/main/ops/systemd) run Tempo, Grafana, and the live page. They need the following:

- This checkout at `~/code/tracefleet`. The unit files contain that path.
- `/usr/bin/grafana`, `/usr/bin/tempo`, and Grafana's files in `/usr/share/grafana`.
- `mise` in `~/.local/bin`, `/usr/local/bin`, or `/usr/bin`, and a finished `pnpm install`.

Stop any `pnpm live` or `tracefleet-observability up` processes first, because the services use the same ports.

1. Link the units. With no flag, the script does not enable or start them:

   ```sh
   cd ~/code/tracefleet
   ops/bin/install-observability-units
   ```

2. Enable and start them:

   ```sh
   systemctl --user enable --now tracefleet-tempo.service tracefleet-grafana.service
   systemctl --user enable --now tracefleet-live.service tracefleet-observability.target
   ```

   `ops/bin/install-observability-units --now` does both steps.

3. Check each service:

   ```sh
   curl -fsS http://127.0.0.1:3200/ready
   curl -fsS http://127.0.0.1:3001/api/health
   curl -fsS http://127.0.0.1:8790/health
   ```

To stop the services, run `systemctl --user stop tracefleet-observability.target`. To remove them, run `ops/bin/install-observability-units --uninstall`. Uninstalling leaves the stored traces in place.

`ops/systemd/noodle-tracefleet.service` is a separate unit for the maintainers' noodle loop. The install script does not touch it.

## Ports

Every TraceFleet listener in this table binds to `127.0.0.1`.

| Port | Service | Set in |
| --- | --- | --- |
| 8790 | Live page. Another free port is used if 8790 is taken. | `--port` or `TRACEFLEET_LIVE_PORT` |
| Any free port | Grok log receiver, opened by `pnpm live` | `--log-port` or `TRACEFLEET_LOG_PORT` |
| 3001 | Grafana | [`grafana.ini`](https://github.com/Trace-Fleet/tracefleet/blob/main/ops/observability/grafana/grafana.ini) |
| 3200 | Tempo HTTP API | [`tempo.yaml`](https://github.com/Trace-Fleet/tracefleet/blob/main/ops/observability/tempo/tempo.yaml) |
| 4319 | Tempo OTLP HTTP receiver | [`tempo.yaml`](https://github.com/Trace-Fleet/tracefleet/blob/main/ops/observability/tempo/tempo.yaml) |
| 9095 | Tempo gRPC | [`tempo.yaml`](https://github.com/Trace-Fleet/tracefleet/blob/main/ops/observability/tempo/tempo.yaml) |

Port 3000 belongs to the separate noodle service. TraceFleet's Grafana does not use it.
