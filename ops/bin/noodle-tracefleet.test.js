import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const launch = fileURLToPath(new URL("./noodle-tracefleet", import.meta.url));
const unitPath = fileURLToPath(new URL("../systemd/noodle-tracefleet.service", import.meta.url));
const marker = '{"marker":"intact"}\n';

function writeExec(path, body) {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function miseStub() {
  return `#!/bin/sh
set -eu
dir=.
while [ $# -gt 0 ]; do
  case "$1" in
    -C)
      dir=$2
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *)
      shift
      ;;
  esac
done
cd "$dir"
if [ -n "\${NOODLE_BIN:-}" ]; then
  if [ "\${1:-}" = noodle ]; then
    shift
  fi
  exec "$NOODLE_BIN" "$@"
fi
exec "$@"
`;
}

function holdStub() {
  return `#!/bin/sh
set -eu
if [ "\${NOODLE_STUB:-}" = crash ]; then
  exit 1
fi
runtime="$PWD/.noodle"
mkdir -p "$runtime"
log="$runtime/cycle.log"
printf '%s\\n' start >> "$log"
sleep 1 &
sleep_pid=$!
trap 'kill "$sleep_pid" 2>/dev/null || true; printf "%s\\n" signaled >> "$log"; exit 1' TERM INT
drained() {
  [ -f "$runtime/control.ndjson" ] || return 1
  grep -q '"action":"stop-all"' "$runtime/control.ndjson" || return 1
  id=$(grep '"action":"drain"' "$runtime/control.ndjson" | sed -nE 's/.*"id":"([^"]*)".*/\\1/p' | tail -n 1)
  [ -n "$id" ] || return 1
  if [ -f "$runtime/applied-ids" ] && grep -qx "$id" "$runtime/applied-ids"; then
    return 1
  fi
  printf '%s\\n' "$id" >> "$runtime/applied-ids"
}
while kill -0 "$sleep_pid" 2>/dev/null; do
  if drained; then
    wait "$sleep_pid" || true
    printf '%s\\n' cycle-finished >> "$log"
    printf '%s\\n' drained >> "$log"
    exit 0
  fi
  sleep 0.05
done
printf '%s\\n' cycle-finished >> "$log"
i=0
while [ "$i" -lt 200 ]; do
  if drained; then
    printf '%s\\n' drained >> "$log"
    exit 0
  fi
  i=$((i + 1))
  sleep 0.05
done
exit 2
`;
}

function project(binBody) {
  const dir = mkdtempSync(join(tmpdir(), "noodle-stop-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeExec(join(bin, "mise"), miseStub());
  writeExec(join(bin, "noodle"), binBody);
  mkdirSync(join(dir, ".noodle"));
  writeFileSync(join(dir, ".noodle", "marker.json"), marker);
  return { dir, bin };
}

function spawnLaunch(dir, bin, env = {}) {
  const childEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    NOODLE_NO_BROWSER: "1",
    ...env,
  };
  if (!Object.hasOwn(env, "NOODLE_BIN")) delete childEnv.NOODLE_BIN;
  const child = spawn(launch, [dir], {
    cwd: dir,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  return {
    child,
    output() {
      return { stdout, stderr };
    },
  };
}

function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error("timed out"));
        return;
      }
      setTimeout(tick, 20);
    };
    tick();
  });
}

function exitCode(child) {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
}

function countLines(path, line) {
  try {
    return readFileSync(path, "utf8").split("\n").filter((item) => item === line).length;
  } catch {
    return 0;
  }
}

function unitValue(text, key) {
  const line = text.split("\n").find((item) => item.startsWith(`${key}=`));
  assert.ok(line, key);
  return line.slice(key.length + 1);
}

function runSystemdCommand(command, home, env) {
  const expanded = command.replaceAll("%h", home).replaceAll("$$", "$");
  return spawnSync("sh", ["-c", expanded], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(home, "bin")}:${process.env.PATH}`,
      ...env,
    },
  });
}

test("stop disables the unit and start enables it", () => {
  const text = readFileSync(unitPath, "utf8");
  assert.match(text, /^WantedBy=default\.target$/m);
  const enable = text.split("\n").find((line) => line.startsWith("ExecStartPre=") && line.includes("systemctl --user enable noodle-tracefleet.service"));
  assert.ok(enable);
  const disable = unitValue(text, "ExecStop");
  const home = mkdtempSync(join(tmpdir(), "unit-enable-"));
  const log = join(home, "systemctl.log");
  mkdirSync(join(home, "bin"));
  writeExec(join(home, "bin", "systemctl"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${shQuote(log)}\n`);
  let ran = runSystemdCommand(enable.slice("ExecStartPre=".length), home, {});
  assert.equal(ran.status, 0, ran.stderr);
  ran = runSystemdCommand(disable, home, {});
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(
    readFileSync(log, "utf8"),
    "--user enable noodle-tracefleet.service\n--user disable noodle-tracefleet.service\n",
  );
});

test("ExecStopPost closes the dashboard on every stop result", () => {
  const text = readFileSync(unitPath, "utf8");
  const command = unitValue(text, "ExecStopPost");
  for (const serviceResult of ["success", "timeout", "exit-code", "signal"]) {
    const home = mkdtempSync(join(tmpdir(), "stop-post-"));
    const log = join(home, "close.log");
    const bin = join(home, "code/tracefleet/ops/bin");
    mkdirSync(bin, { recursive: true });
    writeExec(join(bin, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${shQuote(log)}\n`);
    const ran = runSystemdCommand(command, home, { SERVICE_RESULT: serviceResult });
    assert.equal(ran.status, 0, `${serviceResult}\n${ran.stderr}`);
    assert.equal(readFileSync(log, "utf8").trim(), "--close http://localhost:3000");
  }
});

test("the unit stops through the launch wrapper", () => {
  const text = readFileSync(unitPath, "utf8");
  assert.match(text, /^ExecStart=%h\/code\/tracefleet\/ops\/bin\/noodle-tracefleet$/m);
  assert.match(text, /^KillMode=mixed$/m);
  assert.match(text, /^KillSignal=SIGTERM$/m);
  assert.match(text, /^TimeoutStopSec=90$/m);
  assert.match(text, /^Environment=NOODLE_NO_BROWSER=1$/m);
  assert.match(text, /ExecStopPost=\/bin\/sh -c 'exec %h\/code\/tracefleet\/ops\/bin\/xdg-open --close http:\/\/localhost:3000'/);
  assert.doesNotMatch(text, /SuccessExitStatus/);
  assert.doesNotMatch(text, /noodle start/);
});

test("SIGTERM during a cycle exits 0 and leaves state", async () => {
  const { dir, bin } = project(holdStub());
  const logPath = join(dir, ".noodle", "cycle.log");
  let seen = 0;
  for (let n = 1; n <= 2; n += 1) {
    const launched = spawnLaunch(dir, bin, {});
    try {
      const target = seen + 1;
      try {
        await waitFor(() => countLines(logPath, "start") >= target, 5000);
      } catch (err) {
        throw new Error(`${err.message}\n${launched.output().stderr}`);
      }
      launched.child.kill("SIGTERM");
      const result = await exitCode(launched.child);
      assert.equal(result.signal, null);
      assert.equal(result.code, 0, launched.output().stderr);
      assert.equal(countLines(logPath, "drained"), n);
      assert.equal(countLines(logPath, "cycle-finished"), n);
      assert.equal(countLines(logPath, "signaled"), 0);
      seen = countLines(logPath, "start");
    } finally {
      launched.child.kill("SIGKILL");
    }
  }
  assert.equal(readFileSync(join(dir, ".noodle", "marker.json"), "utf8"), marker);
});

test("an unacked stop remains for the next start", async () => {
  const { dir, bin } = project(holdStub());
  const control = join(dir, ".noodle", "control.ndjson");
  writeFileSync(control, [
    '{"id":"tracefleet-stop-all-stale","action":"stop-all"}',
    '{"id":"tracefleet-drain-stale","action":"drain"}',
    '{"id":"keep-pause","action":"pause"}',
    "",
  ].join("\n"));
  const launched = spawnLaunch(dir, bin, {});
  const logPath = join(dir, ".noodle", "cycle.log");
  try {
    const result = await exitCode(launched.child);
    assert.equal(result.code, 0, launched.output().stderr);
    const pending = readFileSync(control, "utf8");
    assert.match(pending, /keep-pause/);
    assert.match(pending, /tracefleet-drain-stale/);
    assert.match(pending, /tracefleet-stop-all-stale/);
    assert.equal(countLines(logPath, "drained"), 1);
    assert.equal(countLines(logPath, "signaled"), 0);
  } finally {
    launched.child.kill("SIGKILL");
  }
});

test("an acked stop is not applied again on the next start", async () => {
  const { dir, bin } = project(holdStub());
  const control = join(dir, ".noodle", "control.ndjson");
  writeFileSync(control, [
    '{"id":"tracefleet-stop-all-stale","action":"stop-all"}',
    '{"id":"tracefleet-drain-stale","action":"drain"}',
    '{"id":"keep-pause","action":"pause"}',
    "",
  ].join("\n"));
  writeFileSync(join(dir, ".noodle", "control-ack.ndjson"), [
    '{"id":"tracefleet-stop-all-stale","action":"stop-all","status":"ok"}',
    '{"id":"tracefleet-drain-stale","action":"drain","status":"ok"}',
    "",
  ].join("\n"));
  const launched = spawnLaunch(dir, bin, {});
  const logPath = join(dir, ".noodle", "cycle.log");
  try {
    await waitFor(() => countLines(logPath, "start") >= 1, 5000);
    const pending = readFileSync(control, "utf8");
    assert.match(pending, /keep-pause/);
    assert.doesNotMatch(pending, /tracefleet-drain-stale/);
    assert.doesNotMatch(pending, /tracefleet-stop-all-stale/);
    assert.equal(countLines(logPath, "drained"), 0);
    launched.child.kill("SIGTERM");
    const result = await exitCode(launched.child);
    assert.equal(result.code, 0, launched.output().stderr);
    assert.equal(countLines(logPath, "drained"), 1);
    assert.equal(countLines(logPath, "signaled"), 0);
  } finally {
    launched.child.kill("SIGKILL");
  }
});

test("a torn control tail is not completed before noodle starts", async () => {
  const { dir, bin } = project(noteControlStub());
  const control = join(dir, ".noodle", "control.ndjson");
  const body = '{"id":"keep-pause","action":"pause"}\n{"id":"tracefleet-stop-all-torn","action":"stop-al"';
  writeFileSync(control, body);
  const launched = spawnLaunch(dir, bin, {});
  const result = await exitCode(launched.child);
  assert.equal(result.code, 0, launched.output().stderr);
  assert.equal(readFileSync(control, "utf8"), body);
});

function git(dir, args) {
  const hidden = "hidden-value";
  const mailKey = ["user", "email"].join(".");
  const result = spawnSync("git", [
    "-C",
    dir,
    "-c",
    `${mailKey}=${hidden}`,
    "-c",
    `user.name=${hidden}`,
    "-c",
    "commit.gpgsign=false",
    ...args,
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, `${args.join(" ")}\n${result.stderr}`);
  return result.stdout.trim();
}

function shQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function deleteCookStub(paths) {
  const removals = paths.map((path) => `git worktree remove --force ${shQuote(path)}`).join("\n    ");
  return `#!/bin/sh
set -eu
runtime="$PWD/.noodle"
mkdir -p "$runtime"
printf '%s\\n' start >> "$runtime/cycle.log"
while true; do
  if [ -f "$runtime/control.ndjson" ] && grep -q '"action":"stop-all"' "$runtime/control.ndjson"; then
    ${removals}
    git branch -D cook-1
    git branch -D merged-cook
    printf '%s\\n' deleted >> "$runtime/cycle.log"
    exit 0
  fi
  sleep 0.05
done
`;
}

function noteControlStub() {
  return `#!/bin/sh
set -eu
runtime="$PWD/.noodle"
mkdir -p "$runtime"
if [ -f "$runtime/control.ndjson" ]; then
  printf '%s\\n' present >> "$runtime/cycle.log"
else
  printf '%s\\n' absent >> "$runtime/cycle.log"
fi
exit 0
`;
}

test("an empty control file is removed before noodle starts", async () => {
  const { dir, bin } = project(noteControlStub());
  const control = join(dir, ".noodle", "control.ndjson");
  writeFileSync(control, "");
  const launched = spawnLaunch(dir, bin, {});
  const result = await exitCode(launched.child);
  assert.equal(result.code, 0, launched.output().stderr);
  const logPath = join(dir, ".noodle", "cycle.log");
  assert.equal(countLines(logPath, "absent"), 1);
  assert.equal(countLines(logPath, "present"), 0);
});

test("a control command is still present when noodle starts", async () => {
  const { dir, bin } = project(noteControlStub());
  const control = join(dir, ".noodle", "control.ndjson");
  writeFileSync(control, '{"id":"keep-pause","action":"pause"}\n');
  const launched = spawnLaunch(dir, bin, {});
  const result = await exitCode(launched.child);
  assert.equal(result.code, 0, launched.output().stderr);
  const logPath = join(dir, ".noodle", "cycle.log");
  assert.equal(countLines(logPath, "present"), 1);
  assert.match(readFileSync(control, "utf8"), /keep-pause/);
});

test("SIGTERM keeps an unmerged cook commit on its branch", async () => {
  const cookPath = mkdtempSync(join(tmpdir(), "cook-branch-"));
  const mergedPath = mkdtempSync(join(tmpdir(), "cook-merged-"));
  const { dir, bin } = project(deleteCookStub([cookPath, mergedPath]));
  git(dir, ["init", "-q", "-b", "master"]);
  writeFileSync(join(dir, "README"), "init\n");
  git(dir, ["add", "README"]);
  git(dir, ["commit", "-qm", "init"]);
  rmSync(cookPath, { recursive: true, force: true });
  git(dir, ["worktree", "add", "-q", "-b", "cook-1", cookPath]);
  writeFileSync(join(cookPath, "partial-report.md"), "kept\n");
  git(cookPath, ["add", "partial-report.md"]);
  git(cookPath, ["commit", "-qm", "report"]);
  const sha = git(cookPath, ["rev-parse", "HEAD"]);
  rmSync(mergedPath, { recursive: true, force: true });
  git(dir, ["worktree", "add", "-q", "-b", "merged-cook", mergedPath]);
  const launched = spawnLaunch(dir, bin, {});
  const logPath = join(dir, ".noodle", "cycle.log");
  try {
    await waitFor(() => countLines(logPath, "start") >= 1, 5000);
    launched.child.kill("SIGTERM");
    const result = await exitCode(launched.child);
    assert.equal(result.signal, null);
    assert.equal(result.code, 0, launched.output().stderr);
    await waitFor(() => countLines(logPath, "deleted") >= 1, 5000);
  } finally {
    launched.child.kill("SIGKILL");
  }
  assert.equal(git(dir, ["rev-parse", "refs/heads/cook-1"]), sha);
  assert.notEqual(spawnSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", "refs/tracefleet/recovery/cook-1"], { encoding: "utf8" }).status, 0);
  assert.equal(git(dir, ["show", "cook-1:partial-report.md"]), "kept");
  const merged = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", "refs/heads/merged-cook"], { encoding: "utf8" });
  assert.notEqual(merged.status, 0);
  const mergedRecovery = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", "refs/tracefleet/recovery/merged-cook"], { encoding: "utf8" });
  assert.notEqual(mergedRecovery.status, 0);
});

function refMissing(dir, ref) {
  const result = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", ref], { encoding: "utf8" });
  assert.notEqual(result.status, 0, ref);
}

function killPid(pid) {
  if (!pid) return;
  spawnSync("pkill", ["-KILL", "-P", String(pid)]);
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    return;
  }
}

function processFields(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const rest = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
  return { state: rest[0], ppid: Number(rest[1]), pgid: Number(rest[2]) };
}

function running(pid) {
  try {
    const { state } = processFields(pid);
    return state !== "Z" && state !== "X";
  } catch {
    return false;
  }
}

function stopGroup(pid) {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    return;
  }
}

function adoptPidStub() {
  return `#!/bin/sh
set -eu
runtime="$PWD/.noodle"
mkdir -p "$runtime"
snapshot="$runtime/adopted.pids"
: > "$snapshot"
if [ -d "$runtime/sessions" ]; then
  for process_file in "$runtime/sessions"/*/process.json; do
    [ -f "$process_file" ] || continue
    pid=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' "$process_file" | head -n 1)
    if [ -n "$pid" ]; then
      printf '%s\\n' "$pid" >> "$snapshot"
    fi
  done
fi
printf '%s\\n' start >> "$runtime/cycle.log"
while true; do
  if [ -f "$runtime/control.ndjson" ] && grep -q '"action":"stop-all"' "$runtime/control.ndjson"; then
    while IFS= read -r pid || [ -n "$pid" ]; do
      [ -n "$pid" ] || continue
      python3 -c 'import os, signal, sys; os.kill(-os.getpgid(int(sys.argv[1])), signal.SIGTERM)' "$pid"
    done < "$snapshot"
    printf '%s\\n' stopped >> "$runtime/cycle.log"
    exit 0
  fi
  sleep 0.05
done
`;
}

function startBystander(pidFile) {
  const command = `sleep 300 & printf '%s\\n' "$!" > ${shQuote(pidFile)}; while true; do sleep 30; done`;
  const leader = spawn("sh", ["-c", command], { detached: true, stdio: "ignore" });
  leader.unref();
  return leader;
}

function holdDeletedBranchStub(path) {
  return `#!/bin/sh
set -eu
runtime="$PWD/.noodle"
mkdir -p "$runtime"
printf '%s\\n' "$$" > "$runtime/stub.pid"
printf '%s\\n' start >> "$runtime/cycle.log"
while true; do
  if [ -f "$runtime/control.ndjson" ] && grep -q '"action":"stop-all"' "$runtime/control.ndjson" && git rev-parse --verify --quiet refs/tracefleet/recovery/cook-1 >/dev/null 2>&1; then
    git worktree remove --force ${shQuote(path)}
    git branch -D cook-1
    printf '%s\\n' deleted >> "$runtime/cycle.log"
    while true; do
      sleep 0.2
    done
  fi
  sleep 0.05
done
`;
}

function mergeThenDeleteStub(path) {
  return `#!/bin/sh
set -eu
runtime="$PWD/.noodle"
mkdir -p "$runtime"
printf '%s\\n' start >> "$runtime/cycle.log"
while true; do
  if [ -f "$runtime/control.ndjson" ] && grep -q '"action":"stop-all"' "$runtime/control.ndjson"; then
    git worktree remove --force ${shQuote(path)}
    git merge --ff-only cook-1
    git branch -D cook-1
    printf '%s\\n' deleted >> "$runtime/cycle.log"
    exit 0
  fi
  sleep 0.05
done
`;
}

function cookRepo(dir, cookPath) {
  git(dir, ["init", "-q", "-b", "master"]);
  writeFileSync(join(dir, "README"), "init\n");
  git(dir, ["add", "README"]);
  git(dir, ["commit", "-qm", "init"]);
  rmSync(cookPath, { recursive: true, force: true });
  git(dir, ["worktree", "add", "-q", "-b", "cook-1", cookPath]);
  writeFileSync(join(cookPath, "partial-report.md"), "kept\n");
  git(cookPath, ["add", "partial-report.md"]);
  git(cookPath, ["commit", "-qm", "report"]);
  return git(cookPath, ["rev-parse", "HEAD"]);
}

test("the next start restores a cook branch after SIGKILL", async () => {
  const cookPath = mkdtempSync(join(tmpdir(), "cook-kill-"));
  const { dir, bin } = project(holdDeletedBranchStub(cookPath));
  const sha = cookRepo(dir, cookPath);
  const launched = spawnLaunch(dir, bin, {});
  const logPath = join(dir, ".noodle", "cycle.log");
  let stubPid = 0;
  try {
    await waitFor(() => countLines(logPath, "start") >= 1, 5000);
    launched.child.kill("SIGTERM");
    await waitFor(() => countLines(logPath, "deleted") >= 1, 5000);
    stubPid = Number(readFileSync(join(dir, ".noodle", "stub.pid"), "utf8").trim());
    launched.child.kill("SIGKILL");
    await exitCode(launched.child);
  } finally {
    launched.child.kill("SIGKILL");
    killPid(stubPid);
  }
  refMissing(dir, "refs/heads/cook-1");
  assert.equal(git(dir, ["rev-parse", "refs/tracefleet/recovery/cook-1"]), sha);
  writeExec(join(bin, "noodle"), noteControlStub());
  const again = spawnLaunch(dir, bin, {});
  const result = await exitCode(again.child);
  assert.equal(result.code, 0, again.output().stderr);
  assert.equal(git(dir, ["rev-parse", "refs/heads/cook-1"]), sha);
  assert.equal(git(dir, ["show", "cook-1:partial-report.md"]), "kept");
  refMissing(dir, "refs/tracefleet/recovery/cook-1");
});

test("a cook commit merged before restore is not put back", async () => {
  const cookPath = mkdtempSync(join(tmpdir(), "cook-merged-ff-"));
  const { dir, bin } = project(mergeThenDeleteStub(cookPath));
  const sha = cookRepo(dir, cookPath);
  const launched = spawnLaunch(dir, bin, {});
  const logPath = join(dir, ".noodle", "cycle.log");
  try {
    await waitFor(() => countLines(logPath, "start") >= 1, 5000);
    launched.child.kill("SIGTERM");
    const result = await exitCode(launched.child);
    assert.equal(result.code, 0, launched.output().stderr);
    await waitFor(() => countLines(logPath, "deleted") >= 1, 5000);
  } finally {
    launched.child.kill("SIGKILL");
  }
  git(dir, ["merge-base", "--is-ancestor", sha, "HEAD"]);
  refMissing(dir, "refs/heads/cook-1");
  refMissing(dir, "refs/tracefleet/recovery/cook-1");
  assert.equal(git(dir, ["show", "HEAD:partial-report.md"]), "kept");
});

test("a cycle that fails on its own still exits non-zero", async () => {
  const { dir, bin } = project(holdStub());
  const launched = spawnLaunch(dir, bin, { NOODLE_STUB: "crash" });
  const result = await exitCode(launched.child);
  assert.equal(result.signal, null);
  assert.equal(result.code, 1);
  assert.equal(readFileSync(join(dir, ".noodle", "marker.json"), "utf8"), marker);
});

test("real noodle exits 0 when stopped during backlog-sync", { skip: !process.env.NOODLE_BIN, timeout: 45000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "noodle-real-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeExec(join(bin, "mise"), miseStub());
  mkdirSync(join(dir, "adapters"));
  mkdirSync(join(dir, ".agents", "skills"), { recursive: true });
  const receipt = join(dir, "sync.log");
  const receiptArg = JSON.stringify(receipt);
  writeExec(join(dir, "adapters", "backlog-sync"), `#!/bin/sh
printf '%s\\n' start >> ${receiptArg}
sleep 1
printf '%s\\n' '{"id":"1","title":"kept","status":"open"}'
printf '%s\\n' done >> ${receiptArg}
`);
  writeFileSync(join(dir, ".noodle.toml"), `mode = "supervised"

[server]
enabled = false

[skills]
paths = [".agents/skills"]

[adapters.backlog.scripts]
sync = "adapters/backlog-sync"
add = "/bin/true"
done = "/bin/true"
edit = "/bin/true"
`);
  spawnSync("git", ["init", "-q"], { cwd: dir });
  mkdirSync(join(dir, ".noodle"));
  writeFileSync(join(dir, ".noodle", "marker.json"), marker);
  let seen = 0;
  for (let n = 1; n <= 2; n += 1) {
    const launched = spawnLaunch(dir, bin, { NOODLE_BIN: process.env.NOODLE_BIN });
    try {
      const target = seen + 1;
      try {
        await waitFor(() => countLines(receipt, "start") >= target, 10000);
      } catch (err) {
        const output = launched.output();
        throw new Error(`${err.message}\nstdout:${output.stdout}\nstderr:${output.stderr}\nalive:${launched.child.exitCode}`);
      }
      launched.child.kill("SIGTERM");
      const result = await exitCode(launched.child);
      const output = launched.output();
      assert.equal(result.signal, null);
      assert.equal(result.code, 0, output.stderr);
      assert.doesNotMatch(output.stderr, /signal: killed/);
      seen = countLines(receipt, "start");
    } finally {
      launched.child.kill("SIGKILL");
    }
  }
  assert.equal(readFileSync(join(dir, ".noodle", "marker.json"), "utf8"), marker);
  const ack = readFileSync(join(dir, ".noodle", "control-ack.ndjson"), "utf8");
  assert.equal((ack.match(/"action":"drain","status":"ok"/g) || []).length, 2);
  assert.equal((ack.match(/"action":"stop-all","status":"ok"/g) || []).length, 2);
  assert.equal(countLines(receipt, "start"), countLines(receipt, "done"));
});

test("a bystander group survives when process.json names its non-leader", { timeout: 10000 }, async () => {
  const { dir, bin } = project(adoptPidStub());
  const session = join(dir, ".noodle", "sessions", "stale");
  mkdirSync(session, { recursive: true });
  const meta = '{"status":"running"}\n';
  const sessionLog = "kept\n";
  writeFileSync(join(session, "meta.json"), meta);
  writeFileSync(join(session, "session.log"), sessionLog);
  const processPath = join(session, "process.json");
  const memberFile = join(dir, "member.pid");
  const leader = startBystander(memberFile);
  let launched = null;
  try {
    await waitFor(() => {
      try {
        const pid = Number(readFileSync(memberFile, "utf8").trim());
        return pid > 0 && running(pid);
      } catch {
        return false;
      }
    }, 5000);
    const member = Number(readFileSync(memberFile, "utf8").trim());
    const memberFields = processFields(member);
    const leaderFields = processFields(leader.pid);
    assert.notEqual(member, leader.pid);
    assert.equal(memberFields.pgid, leader.pid);
    assert.equal(leaderFields.pgid, leader.pid);
    assert.equal(leaderFields.ppid, process.pid);
    assert.equal(leaderFields.state, "S");
    writeFileSync(processPath, `{"pid":${member}}\n`);
    launched = spawnLaunch(dir, bin, {});
    const logPath = join(dir, ".noodle", "cycle.log");
    try {
      await waitFor(() => countLines(logPath, "start") >= 1, 5000);
    } catch (err) {
      throw new Error(`${err.message}\n${launched.output().stderr}`);
    }
    const goneAfterStart = !existsSync(processPath);
    launched.child.kill("SIGTERM");
    const result = await exitCode(launched.child);
    assert.equal(result.signal, null);
    assert.equal(result.code, 0, launched.output().stderr);
    assert.equal(running(leader.pid), true, "leader");
    assert.equal(running(member), true, "non-leader");
    assert.equal(processFields(member).pgid, leader.pid);
    assert.equal(goneAfterStart, true, "process.json");
    assert.equal(readFileSync(join(session, "meta.json"), "utf8"), meta);
    assert.equal(readFileSync(join(session, "session.log"), "utf8"), sessionLog);
    assert.equal(readFileSync(join(dir, ".noodle", "marker.json"), "utf8"), marker);
  } finally {
    if (launched) launched.child.kill("SIGKILL");
    stopGroup(leader.pid);
  }
});
