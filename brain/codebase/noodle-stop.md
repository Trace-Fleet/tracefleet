# Noodle stop

- The unit main process is `ops/bin/noodle-tracefleet`. `KillMode=mixed` sends SIGTERM only to that process. The wrapper appends a new `stop-all` and `drain`, then waits.
- noodle 0.1.5 `terminateAdoptedSessions` reads `.noodle/sessions/<id>/process.json` and signals `kill(-getpgid(pid), SIGTERM)`. Startup adopts a session when `meta.json` says running and that pid is alive, with no process identity check. A pid left from an earlier boot can be reused, including as a thread tid, and `getpgid` then names the new process group. On 2026-12-10, stopping `noodle-tracefleet.service` on il00k signaled `tracefleet-live.service` and an unrelated desktop app this way.
- Before `noodle start`, the wrapper removes every `.noodle/sessions/*/process.json`. At that moment the previous unit cgroup is already gone, so those files hold stale pids. `meta.json` and session logs stay. The upstream identity check is tracked in poteto/noodle.
- On that signal the wrapper records each unmerged cook branch at `refs/tracefleet/recovery/<branch>`. Wrapper start and a normal exit restore `refs/heads/<branch>` when that name is missing and the commit is not an ancestor of HEAD, then delete the recovery ref. A SIGKILL before exit leaves the ref for the next start. A commit that is already on HEAD drops the ref and does not recreate the branch.
- Before `noodle start`, a zero-byte `.noodle/control.ndjson` is removed. A file with commands stays. Pinned noodle 0.1.5 can still rewrite a control file it created itself. The watcher fix is draft poteto/noodle#26, not the v0.1.5 pin.
- Stop and drain lines are removed at start only when their id is already in `control-ack.ndjson`. An unacked stop stays, and the next start applies it.
- `ExecStop` runs `systemctl --user disable` without `--now`. `ExecStartPre` runs `systemctl --user enable`. `WantedBy=default.target` still starts an enabled unit at login. A stop stays off until the next explicit start.
- `ExecStopPost` runs `xdg-open --close http://localhost:3000` for every `SERVICE_RESULT`.
- A torn control line is still acked by noodle 0.1.5 if that process reads it. The wrapper does not add a newline to a trailing fragment. Accepted until a noodle parser change; forking noodle is larger than the residual risk.
- Cloud-agent cancel waits until a handoff id exists. The loop's cook runtime is `process`.
