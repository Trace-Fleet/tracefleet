# Milestone 1 evidence

Facts for the nested chief-of-staff to worker replay. The recording file is committed at [docs/demos/tracefleet-demo-90s.mp4](../demos/tracefleet-demo-90s.mp4). The kill-switch raw log stays on the maintainer host.

## Merges

All squash. The gate was re-checked on the exact head immediately before each merge: checks green, 0 unresolved Bugbot threads, 0 open code-scanning alerts.

- [#3](https://github.com/Trace-Fleet/tracefleet/pull/3) trace spine: [`181ecba9a95a87f49068463f91367ca6d3e1e8bc`](https://github.com/Trace-Fleet/tracefleet/commit/181ecba9a95a87f49068463f91367ca6d3e1e8bc) (head `16c181ea`)
- [#6](https://github.com/Trace-Fleet/tracefleet/pull/6) docs: [`67a8922d4dde0019ab5a4f8f7579b2564428299e`](https://github.com/Trace-Fleet/tracefleet/commit/67a8922d4dde0019ab5a4f8f7579b2564428299e) (head `37f6fd67`), 2026-12-07 15:15 ET
- [#4](https://github.com/Trace-Fleet/tracefleet/pull/4) clean stop: [`e53f97493ef04272af3594b32ce4fe5e49a21975`](https://github.com/Trace-Fleet/tracefleet/commit/e53f97493ef04272af3594b32ce4fe5e49a21975) (head `35331c05`), 2026-12-07 15:16 ET
- [#5](https://github.com/Trace-Fleet/tracefleet/pull/5) Grafana/Tempo replay: [`1047bc52fb10eecbaa90b987c0cd84dc139d12e0`](https://github.com/Trace-Fleet/tracefleet/commit/1047bc52fb10eecbaa90b987c0cd84dc139d12e0) (head `117863e5`), 2026-12-07 15:58 ET

## Replay trace

Trace `c00182b3d004fe45633de82a97d9b21e`: 5 spans in one trace, chief-of-staff → subagent worker → worker → chat grok-4.7 → execute_tool, W3C traceparent handoff, identity leak check 0. Viewed in the dashboard committed at [ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json](../../ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json).

## 90-second recording

Committed at [docs/demos/tracefleet-demo-90s.mp4](../demos/tracefleet-demo-90s.mp4).

- File `tracefleet-demo-90s.mp4`, h264 yuv420p, 1280x720, 10 fps, 902 frames, duration 90.2 s, 885676 bytes.
- sha256 `ae78b5885047e7abae8aa069a71c2fbfc9114be7161778b86f52132495c08fcb`.
- Captured 2026-12-07 from a headless Chrome on a throwaway profile against loopback Grafana 13.3.2 + Tempo 3.1.1, replaying the trace above (no new model run).
- Storyboard: title 0–8 s, replay output 8–34 s, Grafana waterfall expanded level by level plus execute_tool attributes 34–79 s, closing card 79–90 s.

## Kill switch live retest

The unit merged in `e53f974`, retested 2026-12-07 15:19:41 ET.

- `systemctl --user stop noodle-tracefleet.service` exit 0, about 0.88 s (journal Stopping→Stopped).
- After: `ActiveState=inactive`, `SubState=dead`, `Result=success`, `ExecMainStatus=0`.
- Noodle journal: control command `action=stop-all` `status=ok`; `action=drain` `status=ok`; both acked in `.noodle/control-ack.ndjson`.
- Port `127.0.0.1:3000`: listening before, closed after stop, listening again after restart (HTTP 200).
- Data: 0 state files missing before/after stop and after restart; all key JSON parses; in-flight cooks cancelled and marked failed (expected).
- No new core dumps since the stop; no Chrome launched (`NOODLE_NO_BROWSER=1`).
- Restart: active, `NRestarts=0` after a 60 s watch.
- Raw logs stay on the host (they contain host process listings) at `~/.local/state/tracefleet/runs/20261207-killswitch-retest.log`.
