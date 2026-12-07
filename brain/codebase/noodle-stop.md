# Noodle stop

- Noodle 0.1.5 exits 0 when SIGTERM arrives between cycles. `Run` takes `ctx.Done()`, drains, and returns nil.
- The same signal during a cycle is a hard failure. The cycle context is the signal context, so `exec.CommandContext` SIGKILLs the adapter's `sh -c`. The loop reports `build.brief` / `signal: killed` and exits 1. Exit 1 is not a clean shutdown.
- `systemctl stop` then stores `Result=exit-code` and `ExecMainStatus=1`. `ExecStopPost` runs, and its `SERVICE_RESULT=success` check does not close the dashboard.
- `ops/bin/noodle-tracefleet` is the unit main process. `KillMode=mixed` delivers SIGTERM only to that process. The wrapper appends a new `stop-all` and `drain` to `.noodle/control.ndjson` and waits. Noodle finishes the in-flight adapter, then exits 0. A repeated stop needs a new command id; noodle drops ids already present in `control-ack.ndjson`.
- `TimeoutStopSec=90`. If that cycle does not return, systemd SIGKILLs the cgroup and the unit times out.
- The unit sets `Environment=NOODLE_NO_BROWSER=1`. Without it, noodle starts dashboard Chrome in the unit cgroup. A stop then kills Chrome's helpers and Chrome dumps core with SIGTRAP. `ExecStopPost` still closes `http://localhost:3000` after a successful stop.
- A stop that exceeds `TimeoutStopSec` can die before noodle acks `stop-all` and `drain`. The next start drops `tracefleet-stop-all-*` and `tracefleet-drain-*` lines from `control.ndjson` first. Left in place, noodle applies drain and exits 0, and `Restart=on-failure` does not bring the unit back.
