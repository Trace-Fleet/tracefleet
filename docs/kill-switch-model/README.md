# Kill-switch model

TLA+ model of stopping `noodle-tracefleet.service` with `systemctl --user stop noodle-tracefleet.service`.

`KillSwitch.cfg` sets `PlantBug=FALSE`. `KillSwitchBug.cfg` sets `PlantBug=TRUE`, which models `Restart=on-failure` restarting the unit after a stop.

`run-main/report.md`: TypeOK, NoNewHandoffAfterStop, NoDeadlock, and StopFinishes hold. NoHalfWriteAfterStop, NoAcceptedSpanLost, and HandoffNotOrphaned break.

`run-bug/report.md`: TypeOK and NoDeadlock hold. NoHalfWriteAfterStop, NoAcceptedSpanLost, HandoffNotOrphaned, NoNewHandoffAfterStop, and StopFinishes break.

The replay on il00k on 2026-12-10 is in `replay-2026-12-10.md`. Raw evidence stays on il00k at `~/.local/share/tracefleet/statechart-work/replay-2026-12-10/` (`pre-state.txt`, `path-A-clean-stop.txt`, `path-B-drain-integrity.txt`, `path-C-restart.txt`, `sha256.txt`).

Re-run TLC with `-config KillSwitch.cfg` and `-config KillSwitchBug.cfg`.
