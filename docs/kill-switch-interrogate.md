# Kill switch interrogate

Review of one claim, before a TLA+ model. No unit, wrapper, or noodle code was changed.

## Intent

`systemctl --user stop noodle-tracefleet.service` is supposed to stop the noodle scheduling loop and any cloud agent handoff on il00k, without data loss.

The claim does not hold on the pinned loop. A SIGTERM delivered only to the wrapper exits 0 in about one second and acks `stop-all` and `drain`. That same stop deletes the cook's only commit. The directory it leaves makes the next start of pinned noodle 0.1.5 exit 1.

## Method

Published pstack `/interrogate` from `github.com/cursor/plugins` `main` (`pstack/skills/interrogate/SKILL.md`). It matches the copy on this machine. `~/.cursor/rules/pstack-models.mdc` is absent, so the default panel was Fable, Opus, and Gemini.

| Seat | Result |
| --- | --- |
| Fable | Did not start. Claude Fable 5 requires a data-retention acknowledgement on this account. |
| Composer | Replaced Fable. Filed seven findings. Each command was rerun. |
| Opus | Died on weekly usage before `findings.md`. Two scripts it left were rerun by the owner. They agree with findings 1 and 2. Opus is not counted as a filing model. |
| Gemini | Died on weekly usage. Left a build script and no findings. |
| Grok | Replaced Opus. Filed three findings. Each command was rerun. |

Composer and Grok were separate processes and did not read each other's reports. The owner adjudicated. Two models filed.

Frozen tracefleet revision: `e134aeb0fcf83581d2c8f6a8d5245eb85a09df84`.
Pinned noodle: v0.1.5, `eaa1d5cce36f73e33e81d4855bb2fc47e33d0b24`, from `mise.toml`. Binary `/tmp/arena-ks/out/opus/bin/noodle-v015` is module `v0.1.5` and has no `forwardRuntimeWatcher` symbol.
Upstream main used for comparison: `82d2921c52370f23f29086de81ccfb600939c037`. Binary `/tmp/arena-ks/out/grok/bin/noodle-main` is module `(devel)` and contains `forwardRuntimeWatcher`. `noodle version` prints `v0.1.5` for both binaries because the upstream `VERSION` file still says that.

This VM has no user systemd (`systemctl --user is-system-running` prints `offline`). No probe ran `systemctl`. SIGTERM was sent to the wrapper PID, which is the signal target of `KillMode=mixed`. The live il00k unit was not re-read. The one-line PATH difference below is the operator note from 6:05 AM ET 2026-12-10.

`orders.json` parsed after every stop in these runs. The loss is the failed order and the deleted branch.

## Findings

### 1. A successful stop deletes the cook's commit

Severity: blocker.
Raised by Grok. The owner reran `repro-worktree-loss.sh`. Composer raised the same gap from the evidence file: milestone 1 records in-flight cooks cancelled and marked failed, and its checks (exit 0, acks, JSON parses, "0 state files missing") do not mention the commit. Composer did not run the git repro. Opus did not file. The owner reran Opus's `repro-inflight-cook.sh` before Grok filed: wrapper exit 0, both orders `failed`, cook worktree removed.

Evidence: `loop/cook_completion.go:233-236` calls `failStage` for `StageResultCancelled`. `loop/cook_completion.go:267` calls `cleanupCookWorktree`. `loop/cook_failure.go:39-41` calls `Cleanup` with `Force: true`. `worktree/commands_cleanup.go:82-93` force-removes the worktree and runs `git branch -D`. Milestone text: `docs/evidence/milestone-1.md:32-35`.

Failure mode: the cook has committed on its worktree branch. `stop-all` force-kills the session. The completion path marks the stage cancelled and deletes that branch. `master` stays at the init commit. The report object is unreachable and is not in the main reflog. The next start logs `startup archived failed order` and drops the fleet-check order from `orders.json`.

Property: safety. `StopAcked => still_reachable(commit_reachable_at_Stop)`.

Owner rerun (pinned v0.1.5, SIGTERM to the wrapper only):

```
project=/tmp/grok-wt-smCBLb
wrapper_exit=0 elapsed_ms=1010
sha=c7b3eb28a56c8692f95e48a8bd71d1e1391576ee
---- after stop ----
branches:
* master 3e713ab init
cat-file:
commit
fsck dangling:
unreachable commit c7b3eb28a56c8692f95e48a8bd71d1e1391576ee
reflog:
3e713ab refs/heads/master@{0}: commit (initial): init
```

Acks were `stop-all` `status=ok` and `drain` `status=ok`. Both orders in `orders.json` were `status: failed`. The claim requires the branch `fleet-check-2026-12-10-0-fleet-check` to still contain `c7b3eb28a56c8692f95e48a8bd71d1e1391576ee`, and `partial-report.md` to still exist.

### 2. The next pinned start exits 1

Severity: high.
Raised by Grok. The owner reran three starts on the post-stop directory from finding 1. The same exit 1 appeared in the second start inside `repro-worktree-loss.sh`, and in three starts inside the owner rerun of Opus's `repro-restart-crash.sh`. Composer did not run this probe.

Evidence: `loop/control.go:112` truncates `control.ndjson` with `os.WriteFile` after every read, including an empty file. `loop/loop.go:382-390` runs `Cycle` on every `control.ndjson` event and returns the watcher error from the process. The drain exit that returns from `Run` is the ticker arm at `loop/loop.go:373-380`. The watcher arm runs `Cycle` and returns on watcher error. Upstream `82d2921` moves watcher events onto a coalesced side path (`forwardRuntimeWatcher` / `enqueueRuntimeCycle`). Draft [poteto/noodle#26](https://github.com/poteto/noodle/pull/26) is the open fix for the self-triggered watcher. `mise.toml` pins v0.1.5.

Failure mode: the stop leaves an empty `control.ndjson`. The next pinned start rewrites that file on every cycle. The watcher treats each rewrite as another cycle. The inotify queue overflows and the process exits 1. Deleting `control.ndjson` before start avoids the overflow. The unit's `Restart=on-failure` (`ops/systemd/noodle-tracefleet.service:18-19`) restarts a non-zero process exit. `WantedBy=default.target` (`ops/systemd/noodle-tracefleet.service:22`) starts the unit again at login. This VM did not run systemd, so those two lines were not executed. The process exit was.

Property: safety. Rewriting unchanged `control.ndjson` bytes does not take the process to `Exited`.

Owner rerun, three times, on `/tmp/grok-wt-smCBLb` after finding 1, binary v0.1.5, `timeout 8`:

```
rep 1 exit=1
watch runtime directory: fsnotify: queue or buffer overflow
rep 2 exit=1
watch runtime directory: fsnotify: queue or buffer overflow
rep 3 exit=1
watch runtime directory: fsnotify: queue or buffer overflow
```

A copy of that directory, upstream binary, `timeout 15`: `upstream_poststop_exit=124` (still running when timeout sent SIGTERM). A second copy with `control.ndjson` removed, pinned binary, `timeout 15`: `no_control_file_exit=124`.

The claim requires the pinned process to stay running, with no `watch runtime directory: fsnotify: queue or buffer overflow` line.

### 3. A torn control line is acked, then the file is truncated

Severity: medium.
Raised by Grok. The owner reran `repro-partial-control.sh`. Composer did not run it.

Evidence: `loop/control.go:121-131` splits the file on newlines and parses every non-empty fragment, including a last fragment with no newline. `loop/control.go:136-147` turns a JSON error into an ack whose message is `invalid command JSON`. `loop/control.go:112` then truncates the whole file.

Failure mode: a short write is treated as a finished command. The ack is recorded and the file is truncated, so the rest of the line cannot arrive. A complete `stop-all` plus a `drain` cut at `drai` leaves `loop_state` at `running`. A `stop-all` cut at `stop-al` is discarded, `loop_state` stays `running`, and a cook is dispatched (`claude_starts=1`). The `signal: killed` and `context canceled` lines at the end of those two runs are the script's own SIGTERM/SIGKILL after 8 seconds.

Property: safety. An incomplete control line is not consumed and is not truncated.

Owner rerun, torn drain:

```
still_alive_after_8s pid=903065
exit=running alive_at_8s=yes
{"id":"tracefleet-stop-all-1","action":"stop-all","status":"ok",...}
{"id":"","action":"unknown","status":"error","message":"invalid command JSON",...}
loop_state: running
```

Torn `stop-all`:

```
still_alive_after_8s pid=905528
exit=running alive_at_8s=yes
{"id":"","action":"unknown","status":"error","message":"invalid command JSON",...}
claude_starts=1
loop_state: running
```

Intact pair in the same script: `exit=0`, both acks `status=ok`, `loop_state: draining`, `claude_starts=0`.

The claim requires a partial line to remain until the writer finishes it, and a partial `stop-all` to behave like the intact pair (`exit=0`, `claude_starts=0`).

### 4. The next wrapper start deletes unacked stop lines

Severity: high.
Raised by Composer. The owner reran `repro-drop-stale-stops.sh`. Grok did not run it.

Evidence: `ops/bin/noodle-tracefleet:41-60`. `drop_stale_stops` drops every line matching `tracefleet-stop-all-*` or `tracefleet-drain-*` before `mise exec` starts noodle. The repo test `an unacked stop does not drain the next start` asserts this.

Failure mode: a stop that dies before noodle acks leaves those two lines in `control.ndjson`. The next start removes them. The new process never observes the stop. `TimeoutStopSec=90` (`ops/systemd/noodle-tracefleet.service:16`) was not executed here. This probe is the start that follows an unacked stop.

Property: safety. An unacked `stop-all` or `drain` is still in `control.ndjson` at the next start until noodle acks it.

Owner rerun. Seeded file contained `tracefleet-stop-all-stale`, `tracefleet-drain-stale`, and `keep-pause`. After the wrapper started:

```
--- control after wrapper start ---
{"id":"keep-pause","action":"pause"}
```

The claim requires the two `tracefleet-*` lines to remain until `control-ack.ndjson` records them.

### 5. ExecStopPost closes the dashboard only when SERVICE_RESULT=success

Severity: medium.
Raised by Composer. The owner reran `repro-execstoppost-timeout.sh`. Grok did not raise it.

Evidence: `ops/systemd/noodle-tracefleet.service:17`. `HANDOFF.md` browser policy: `ExecStopPost` runs `--close http://localhost:3000` only when `SERVICE_RESULT` is `success`.

Failure mode: a stop whose result is `timeout`, or any other non-success result, skips `xdg-open --close`. The loop can be dead while the dashboard tab is left up. This VM did not produce a systemd `SERVICE_RESULT`. The shell guard was executed with the variable set.

Property: safety. A completed stop with `service_result /= success` does not close the dashboard. A completed stop with `service_result = success` does.

Owner rerun:

```
17:ExecStopPost=/bin/sh -c 'if [ "$$SERVICE_RESULT" = success ]; then exec %h/code/tracefleet/ops/bin/xdg-open --close http://localhost:3000; fi'
skip_close
would_close_browser
```

`skip_close` is `SERVICE_RESULT=timeout`. `would_close_browser` is `SERVICE_RESULT=success`. The documented stop requires the close on a timeout stop as well as on a success stop.

### 6. stop does not disarm the unit

Severity: medium.
Raised by Composer. The owner reran `repro-wantedby-still-enabled.sh`. Grok quoted the same `[Install]` lines as the reason finding 2 matters at the next login, and did not run systemd either.

Evidence: `ops/systemd/noodle-tracefleet.service:21-22`, `WantedBy=default.target`. The unit has no `disable` in `ExecStop` or `ExecStopPost`. The script's line `stop does not run disable; enablement survives stop` is the script speaking. The unit text is the evidence. A user manager was not available, so `systemctl is-enabled` was not run.

Failure mode: `systemctl --user stop` stops the current process. An enabled unit pulled in by `default.target` starts again at the next user session. That start is finding 2's crashing start when the post-stop `control.ndjson` is still there.

Property: liveness of the enabled unit, which is the opposite of a persistent kill. `Enabled => eventually Active` across a new login. A kill switch that stays stopped needs a safety property: `Stopped => ~Enabled`.

Owner rerun:

```
[Install]
WantedBy=default.target
stop does not run disable; enablement survives stop
```

The claim, read as a kill switch, requires the unit to stay inactive across login until an explicit start.

### 7. The handoff this unit can stop is a local process cook

Severity: medium.
Raised by Composer. The owner reran the grep and `TestDispatcherFactoryRejectsUnknownRuntime`. Grok's repros drive that local cook with a `claude` stub and show `stop-all` ending it (finding 1). Grok did not dispatch runtime `cursor`.

Evidence: `.agents/skills/schedule/SKILL.md:19` sets `"runtime": "process"` on every stage. `loop/defaults.go:48-50` registers `process`, and `sprites` only when configured. `dispatcher/factory_test.go:71-82` rejects runtime `cursor`. `loop/control.go:309-314` `controlStopAll` calls `ForceKill` on `activeCooksByOrder` only.

Failure mode: a Cursor cloud agent is not a session this unit starts, and `stop-all` has no cloud cancel call. The handoff the loop does start is a local process. Stopping the unit force-kills that process and then deletes its branch (finding 1). A remote agent started by some other path is outside this stop.

Property: safety. `Stop => local_process_cooks = {}`. A model of "cloud agent" has to name a remote id. The pinned loop has no such id, so `remote_cloud_agents = {}` for the whole behavior, or the model is of a system this unit is not.

Owner rerun:

```
19:- Use a descriptive slug as the order `id`. Set `"runtime": "process"` on every stage.
=== RUN   TestDispatcherFactoryRejectsUnknownRuntime
--- PASS: TestDispatcherFactoryRejectsUnknownRuntime (0.00s)
PASS
ok  	github.com/poteto/noodle/dispatcher	0.004s
```

`loop/defaults.go:48-50` is the `process` registration. The claim requires a stop to cancel every cloud agent the loop handed off. The pinned loop refuses that runtime instead of cancelling it.

## Dropped

Composer filed two further items. Both commands were rerun. They do not break this stop.

Direct cancel of noodle's cycle context while `backlog.sync` is running returns `signal: killed` (`GOTOOLCHAIN=auto go run repro-adapter-ctx-cancel.go` against v0.1.5). `KillMode=mixed` sends the stop signal to the main PID. The probes sent SIGTERM to the wrapper, and the wrapper exited 0. That probe is a different signal target.

Live `Environment=PATH` omits `%h/code/tracefleet/ops/bin`. The repo line is `ops/systemd/noodle-tracefleet.service:7`. The live line is the operator note, not a command run on il00k. `ExecStart` and `ExecStopPost` use absolute paths, so this line does not change the stop binaries.

Counts: Composer filed 7, 5 kept (findings 4, 5, 6, 7, and the milestone half of finding 1), 2 dropped. Grok filed 3, 3 kept (findings 1, 2, 3). Fable, Opus, and Gemini filed 0.

## What these runs did not do

No probe ran `systemctl`, waited out `TimeoutStopSec=90`, or sent SIGKILL to the cgroup. No probe observed `Restart=on-failure` start the unit. The service restart on il00k (MainPID 10948 since 2026-12-09 22:54:08 EST, previously pid 1034) is the operator note. These runs do not identify which of finding 2, finding 6, or a manual restart it was.

The milestone 1 raw log is not in the repo (`docs/evidence/milestone-1.md:38`). The 2026-12-07 retest shows one stop that reached `Result=success`. Finding 1 shows those same checks holding while the cook commit is unreachable.

## Invariants for the TLA+ model

Check these. Safety unless marked liveness.

1. Safety. After `stop-all` and `drain` are acked, every commit that was reachable from a cook branch at the stop is still reachable from some ref.
2. Safety. `orders.json` parses. A stop that cancels a cook is an explicit transition to `failed`, visible in the model, and the failed order's branch is not deleted in the same step.
3. Safety. An incomplete `control.ndjson` line is not applied and is not truncated.
4. Safety. An unacked `tracefleet-stop-all-*` or `tracefleet-drain-*` line is still in `control.ndjson` when the wrapper starts, until an ack exists.
5. Safety. A write of `control.ndjson` that does not change its bytes does not move the process to `Exited`.
6. Safety. SIGTERM of a stop is delivered to the wrapper only. The noodle process and its cooks do not receive that signal. SIGKILL after `TimeoutStopSec` is a separate action and applies to the whole cgroup.
7. Safety. `ExecStopPost` closes the dashboard if and only if `service_result = success`.
8. Safety. `Stopped` does not imply `~Enabled`. Liveness, if the unit stays enabled: a new login reaches `Active`. The kill-switch property, if that is what is wanted, is the safety negation `Stopped => ~Enabled`.
9. Safety. The only cook runtime is `process`. `Stop` leaves no local cook process. There is no remote cloud id to cancel.
10. Liveness. A stop whose control lines are intact, and whose cooks exit within `TimeoutStopSec`, reaches wrapper exit 0. That liveness property does not imply invariant 1.

## Decisions (2026-12-10)

Ryan decided each finding. The TLA+ model in [docs/kill-switch-model/](kill-switch-model/) was not re-run after these fixes. Deploying the fixed unit and wrapper to il00k needs a separate yes.

1. Fixed in `bde662f` (`fix(ops): keep an unmerged cook branch when the loop stops`) and `b982330` (`fix(ops): restore cook branches from recovery refs on start`). Tests: `SIGTERM keeps an unmerged cook commit on its branch`, `the next start restores a cook branch after SIGKILL`, `a cook commit merged before restore is not put back`. Noodle still force-removes the worktree. The wrapper stores an unmerged cook commit on `refs/tracefleet/recovery/<branch>`. Start and a normal exit restore `refs/heads/<branch>` when that name is missing and the commit is not an ancestor of HEAD, then delete the recovery ref. A SIGKILL before exit leaves the ref for the next start. A commit already on HEAD drops the ref and does not recreate the branch.
2. Fixed in `1196c36` (`fix(ops): remove an empty control file before noodle starts`). Test: `an empty control file is removed before noodle starts`. The wrapper deletes a zero-byte `control.ndjson` before exec, which is the next-start failure reproduced on pinned noodle 0.1.5. A process that later creates the file can still overflow inside noodle. That watcher fix is draft [poteto/noodle#26](https://github.com/poteto/noodle/pull/26) and is not in the v0.1.5 pin. il00k did not reproduce the overflow in one 35s attempt.
3. Accepted. No code commit. Noodle v0.1.5 `loop/control.go` acks a no-newline fragment and then truncates `control.ndjson`. The wrapper writes whole lines under `control.lock`, which noodle also holds, so a torn line is a crash mid-write or a writer that skips the lock. Forking noodle to change the parser is larger than that residual risk: the il00k replay had 0 truncated ndjson lines and did not exercise SIGKILL. The start filter in `a019dbd` writes a trailing fragment back without adding a newline (test `a torn control tail is not completed before noodle starts`). Noodle still acks a fragment if it reads one.
4. Fixed in `a019dbd` (`fix(ops): keep an unacked stop line for the next start`). Test: `an unacked stop remains for the next start`. Only stop and drain lines whose ids are already in `control-ack.ndjson` are removed. An unacked stop still drains the next start.
5. Fixed in `f418c61` (`fix(ops): close the dashboard on every stop result`). Test: `ExecStopPost closes the dashboard on every stop result`. `ExecStopPost` runs `xdg-open --close http://localhost:3000` for `success`, `timeout`, `signal`, and `exit-code`.
6. Fixed in `bf495b2` (`fix(ops): disable the noodle unit on stop and enable it on start`). Test: `stop disables the unit and start enables it`. `ExecStop` runs `systemctl --user disable` without `--now`, so it does not wait on the stop job. `ExecStartPre` runs `systemctl --user enable`. `WantedBy=default.target` remains. An enabled unit still starts at login, and a stop stays off until the next explicit start.
7. Dropped until cloud-agent handoffs exist. No code commit. This unit stops local `process` cooks only. The dispatcher rejects runtime `cursor`, and the loop has no remote id to cancel.
