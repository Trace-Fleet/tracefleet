import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

test("the unit stops through the launch wrapper", () => {
  const text = readFileSync(unitPath, "utf8");
  assert.match(text, /^ExecStart=%h\/code\/tracefleet\/ops\/bin\/noodle-tracefleet$/m);
  assert.match(text, /^KillMode=mixed$/m);
  assert.match(text, /^KillSignal=SIGTERM$/m);
  assert.match(text, /^TimeoutStopSec=90$/m);
  assert.match(text, /^Environment=NOODLE_NO_BROWSER=1$/m);
  assert.match(text, /ExecStopPost=\/bin\/sh -c 'if \[ "\$\$SERVICE_RESULT" = success \]; then exec %h\/code\/tracefleet\/ops\/bin\/xdg-open --close http:\/\/localhost:3000; fi'/);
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

test("an unacked stop does not drain the next start", async () => {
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
    await waitFor(() => countLines(logPath, "start") >= 1, 5000);
    const pending = readFileSync(control, "utf8");
    assert.match(pending, /keep-pause/);
    assert.doesNotMatch(pending, /tracefleet-drain-stale/);
    assert.doesNotMatch(pending, /tracefleet-stop-all-stale/);
    launched.child.kill("SIGTERM");
    const result = await exitCode(launched.child);
    assert.equal(result.code, 0, launched.output().stderr);
    assert.equal(countLines(logPath, "drained"), 1);
    assert.equal(countLines(logPath, "signaled"), 0);
  } finally {
    launched.child.kill("SIGKILL");
  }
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
