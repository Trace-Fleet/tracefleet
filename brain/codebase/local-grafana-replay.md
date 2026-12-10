# Local Grafana replay

- Configs live in `ops/observability/grafana/` and `ops/observability/tempo/tempo.yaml`. Start them with `ops/bin/tracefleet-observability up|down`.
- Grafana 13.3.2 on Arch is `grafana server` with homepath `/usr/share/grafana`. `grafana-server` is removed. `preinstall_disabled = true` still blocks catalog downloads. Tempo is not in that package. `ensure-plugin` installs catalog plugin `tempo` 13.5.1 into a staging directory and moves it into `$TRACEFLEET_STATE/grafana/plugins` only after `plugin.json` matches. A failed install leaves the previous plugin. If the script's Grafana is already running, `up` restarts it after a replacement. The unit runs `ensure-plugin` from `ExecStartPre`. `--uninstall` leaves state files in place.
- Tempo 3.1.1 expands `${TRACEFLEET_STATE}` only when started with `-config.expand-env=true`. The packaged `/etc/tempo/config.yml` is a Tempo 2.x file and does not start 3.1.1.
- State directory is `${XDG_STATE_HOME:-$HOME/.local/state}/tracefleet`. `TRACEFLEET_STATE_DIR` overrides it. Data, logs, and plugins stay out of the repo.
- Listen addresses stay `127.0.0.1`. Grafana anonymous role is Viewer on port 3001. Dashboard uid is `tracefleet-replay`. Tempo datasource uid is `tempo`. The traces panel target is `queryType` `traceId` and the time range is `now-6h` to `now`. `verify <trace-id>` posts that target to `/api/ds/query`. OTLP HTTP is port 4319.
- Fixture playback and `pnpm replay` rebase captured `timeUnixNano` onto the run clock. Offsets and parent links stay. A fixture trace is inside the dashboard window.
- User units live in `ops/systemd/` and install with `ops/bin/install-observability-units`. The script links them and reloads; it does not enable or start them. State is `%S/tracefleet`. The checkout path in the units is `~/code/tracefleet`. System `tempo.service` and `grafana.service` stay disabled. `noodle-tracefleet.service` is unchanged. `tracefleet-live.service` runs `mise exec -- pnpm live` with `TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces`.
- `packages/otel-spine/demo/load-spans.mjs` posts a caller's `spans.jsonl` to loopback Tempo on port 4319. `live-demo.mjs` is a one-shot `grok` capture. It receives Grok logs on an ephemeral loopback port and posts spans to `http://127.0.0.1:4319/v1/traces`. `pnpm live` is the interactive page on `packages/otel-spine/demo/live.mjs`. See [[codebase/live-demo]].
- Committed files must not contain identity attribute names. Build those names with `join`, as `packages/otel-spine/src/identity.js` does. `publicAttributes` strips them before export.

## Links
- [[index]]
- [[codebase/grok-native-otel]]
- [[codebase/live-demo]]
