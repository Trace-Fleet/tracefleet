import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { repoRoot } from "../demo/paths.mjs";

const unitsDir = join(repoRoot, "ops/systemd");
const tempoUnit = join(unitsDir, "tracefleet-tempo.service");
const grafanaUnit = join(unitsDir, "tracefleet-grafana.service");
const liveUnit = join(unitsDir, "tracefleet-live.service");
const targetUnit = join(unitsDir, "tracefleet-observability.target");
const unitFiles = [tempoUnit, grafanaUnit, liveUnit, targetUnit];
const install = join(repoRoot, "ops/bin/install-observability-units");
const unitNames = [
  "tracefleet-tempo.service",
  "tracefleet-grafana.service",
  "tracefleet-live.service",
  "tracefleet-observability.target",
];

function parseUnit(text) {
  const sections = {};
  let section = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^\[([A-Za-z]+)\]$/.exec(line);
    if (header) {
      section = header[1];
      sections[section] ??= [];
      continue;
    }
    if (!section) throw new Error(`key outside section: ${line}`);
    const eq = line.indexOf("=");
    if (eq <= 0) throw new Error(`bad line: ${line}`);
    sections[section].push([line.slice(0, eq).trim(), line.slice(eq + 1).trim()]);
  }
  return sections;
}

function values(unit, section, key) {
  return (unit[section] ?? []).filter(([name]) => name === key).map(([, value]) => value);
}

function one(unit, section, key) {
  const found = values(unit, section, key);
  assert.equal(found.length, 1, `${section}.${key} => ${found.join(" | ")}`);
  return found[0];
}

function ipv4s(text) {
  return text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
}

function assertLoopback(text, label) {
  assert.deepEqual(ipv4s(text).filter((ip) => ip !== "127.0.0.1"), [], label);
  assert.equal(text.includes("0.0.0.0"), false, label);
  assert.equal(text.includes("[::]"), false, label);
  assert.equal(text.includes("/home/"), false, label);
  assert.equal(text.includes("4318"), false, label);
}

test("tempo OTLP HTTP is 127.0.0.1:4319 and state paths are templated", () => {
  const tempo = readFileSync(join(repoRoot, "ops/observability/tempo/tempo.yaml"), "utf8");
  const grafana = readFileSync(join(repoRoot, "ops/observability/grafana/grafana.ini"), "utf8");
  const loadSpans = readFileSync(join(repoRoot, "packages/otel-spine/demo/load-spans.mjs"), "utf8");
  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  assert.match(tempo, /endpoint: 127\.0\.0\.1:4319/);
  assert.equal(tempo.includes("4318"), false);
  assert.match(tempo, /\$\{TRACEFLEET_STATE\}\/tempo\//);
  assert.equal(tempo.includes("/home/"), false);
  assert.match(grafana, /http_addr = 127\.0\.0\.1/);
  assert.match(grafana, /http_port = 3001/);
  assert.match(loadSpans, /http:\/\/127\.0\.0\.1:4319/);
  assert.equal(loadSpans.includes("4318"), false);
  assert.match(readme, /http:\/\/127\.0\.0\.1:4319\/v1\/traces/);
  assert.match(readme, /http:\/\/127\.0\.0\.1:4319/);
});

test("user units bind loopback, restart on failure, and stop tempo on SIGTERM", () => {
  const parsed = Object.fromEntries(unitFiles.map((file) => [file, parseUnit(readFileSync(file, "utf8"))]));
  for (const file of unitFiles) {
    const text = readFileSync(file, "utf8");
    assertLoopback(text, file);
    if (file.endsWith(".service")) {
      assert.equal(one(parsed[file], "Service", "Restart"), "on-failure", file);
      assert.equal(one(parsed[file], "Service", "KillSignal"), "SIGTERM", file);
      const killMode = file.endsWith("tracefleet-live.service") ? "control-group" : "mixed";
      assert.equal(one(parsed[file], "Service", "KillMode"), killMode, file);
      assert.equal(one(parsed[file], "Install", "WantedBy"), "default.target", file);
      assert.equal(one(parsed[file], "Unit", "PartOf"), "tracefleet-observability.target", file);
    }
  }

  const tempo = parsed[tempoUnit];
  const tempoStart = one(tempo, "Service", "ExecStart");
  assert.match(tempoStart, /^\/usr\/bin\/tempo /);
  assert.match(tempoStart, /-config\.file=%h\/code\/tracefleet\/ops\/observability\/tempo\/tempo\.yaml /);
  assert.match(tempoStart, /-config\.expand-env=true/);
  assert.equal(one(tempo, "Service", "Environment"), "TRACEFLEET_STATE=%S/tracefleet");
  assert.equal(one(tempo, "Service", "TimeoutStopSec"), "330");
  assert.match(one(tempo, "Service", "ExecStartPre"), /^\/bin\/mkdir -p %S\/tracefleet\/tempo\//);

  const grafana = parsed[grafanaUnit];
  const grafanaStart = one(grafana, "Service", "ExecStart");
  assert.match(grafanaStart, /^\/usr\/bin\/grafana server /);
  assert.match(grafanaStart, /--homepath \/usr\/share\/grafana/);
  assert.match(grafanaStart, /--config %h\/code\/tracefleet\/ops\/observability\/grafana\/grafana\.ini$/);
  const grafanaPre = values(grafana, "Service", "ExecStartPre");
  assert.equal(grafanaPre.length, 2);
  assert.match(grafanaPre[0], /^\/bin\/mkdir -p %S\/tracefleet\/grafana\//);
  assert.equal(grafanaPre[1], "%h/code/tracefleet/ops/bin/tracefleet-observability ensure-plugin");
  assert.equal(grafanaStart.includes("3000"), false);
  const grafanaEnv = values(grafana, "Service", "Environment");
  assert.ok(grafanaEnv.includes("TRACEFLEET_STATE=%S/tracefleet"));
  assert.ok(grafanaEnv.includes("TRACEFLEET_PROVISIONING=%h/code/tracefleet/ops/observability/grafana/provisioning"));
  assert.ok(grafanaEnv.includes("TRACEFLEET_DASHBOARDS=%h/code/tracefleet/ops/observability/grafana/provisioning/dashboards"));

  const live = parsed[liveUnit];
  assert.equal(one(live, "Unit", "After"), "tracefleet-tempo.service");
  assert.equal(one(live, "Unit", "Wants"), "tracefleet-tempo.service");
  assert.equal(one(live, "Service", "ExecStart"), "mise exec -- pnpm live");
  assert.equal(one(live, "Service", "WorkingDirectory"), "%h/code/tracefleet");
  const liveEnv = values(live, "Service", "Environment");
  assert.ok(liveEnv.includes("TRACEFLEET_OTLP_ENDPOINT=http://127.0.0.1:4319/v1/traces"));
  assert.ok(liveEnv.includes("TRACEFLEET_LIVE_PORT=8790"));
  assert.equal(readFileSync(liveUnit, "utf8").includes("3000"), false);

  const target = parsed[targetUnit];
  assert.equal(one(target, "Install", "WantedBy"), "default.target");
  const wants = one(target, "Unit", "Wants").split(/\s+/);
  assert.deepEqual(wants, unitNames.slice(0, 3));
  assert.equal(values(target, "Unit", "Requires").length, 0);
});

test("systemd-analyze verify reports only missing binaries", () => {
  const analyze = spawnSync("systemd-analyze", ["verify", ...unitFiles], { encoding: "utf8" });
  if (analyze.error && analyze.error.code === "ENOENT") return;
  assert.equal(analyze.error, undefined);
  const lines = `${analyze.stdout}\n${analyze.stderr}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const ours = /tracefleet-(?:tempo|grafana|live|observability)/;
  const missingBin = / is not executable: No such file or directory$/;
  const aboutOurs = lines.filter((line) => ours.test(line) && !missingBin.test(line));
  assert.deepEqual(aboutOurs, []);
  if (analyze.status !== 0) {
    assert.ok(lines.length > 0, "systemd-analyze verify failed without diagnostics");
  }
});

function fakeSystemctl(dir) {
  const bin = join(dir, "bin");
  const log = join(dir, "systemctl.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "systemctl"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 0\n`, { mode: 0o755 });
  return log;
}

function runInstall(args, dir) {
  const log = fakeSystemctl(dir);
  const config = join(dir, "config");
  const result = spawnSync(install, args, {
    encoding: "utf8",
    env: {
      PATH: `${join(dir, "bin")}:/usr/bin:/bin`,
      HOME: join(dir, "home"),
      XDG_CONFIG_HOME: config,
    },
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
  return { ...result, calls, dest: join(config, "systemd/user") };
}

test("install script links units and does not enable them", () => {
  assert.equal(statSync(install).mode & 0o111, 0o111);
  const syntax = spawnSync("sh", ["-n", install], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);

  const dir = mkdtempSync(join(tmpdir(), "tracefleet-units-"));
  const first = runInstall([], dir);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(first.calls, ["--user daemon-reload"]);
  assert.equal(first.stdout, [
    "systemctl --user enable --now tracefleet-tempo.service tracefleet-grafana.service",
    "systemctl --user enable --now tracefleet-live.service tracefleet-observability.target",
    "",
  ].join("\n"));
  for (const name of unitNames) {
    assert.equal(readlinkSync(join(first.dest, name)), join(unitsDir, name));
  }

  const again = runInstall([], dir);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(again.calls, ["--user daemon-reload", "--user daemon-reload"]);
  for (const name of unitNames) {
    assert.equal(readlinkSync(join(again.dest, name)), join(unitsDir, name));
  }

  const enable = runInstall(["--enable"], dir);
  assert.equal(enable.status, 0, enable.stderr);
  assert.equal(enable.calls.at(-1), `--user enable ${unitNames.join(" ")}`);
  assert.equal(enable.calls.at(-1).includes("--now"), false);

  const now = runInstall(["--now"], dir);
  assert.equal(now.status, 0, now.stderr);
  assert.equal(now.calls.at(-1), `--user enable --now ${unitNames.join(" ")}`);

  const removed = runInstall(["--uninstall"], dir);
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(removed.calls.at(-2), `--user disable --now ${unitNames.join(" ")}`);
  assert.equal(removed.calls.at(-1), "--user daemon-reload");
  for (const name of unitNames) {
    assert.equal(existsSync(join(removed.dest, name)), false);
  }

  const removedAgain = runInstall(["--uninstall"], dir);
  assert.equal(removedAgain.status, 0, removedAgain.stderr);
  assert.equal(removedAgain.calls.at(-1), "--user daemon-reload");
  assert.equal(removedAgain.calls.at(-1).includes("disable"), false);

  const usage = runInstall(["--uninstall", "--now"], dir);
  assert.equal(usage.status, 2, usage.stderr);
  assert.match(usage.stderr, /usage: install-observability-units/);
  const unknown = runInstall(["--start"], dir);
  assert.equal(unknown.status, 2);
});

test("uninstall leaves trace data in the state directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "tracefleet-units-state-"));
  const trace = join(dir, "home/.local/state/tracefleet/tempo/blocks/keep.bin");
  const plugin = join(dir, "home/.local/state/tracefleet/grafana/plugins/tempo/plugin.json");
  mkdirSync(dirname(trace), { recursive: true });
  mkdirSync(dirname(plugin), { recursive: true });
  writeFileSync(trace, "trace");
  writeFileSync(plugin, "{\"id\":\"tempo\"}\n");
  const removed = runInstall(["--uninstall"], dir);
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(readFileSync(trace, "utf8"), "trace");
  assert.equal(readFileSync(plugin, "utf8"), "{\"id\":\"tempo\"}\n");
});

test("uninstall removes links when systemctl disable fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "tracefleet-units-fail-"));
  const linked = runInstall([], dir);
  assert.equal(linked.status, 0, linked.stderr);
  const log = join(dir, "systemctl.log");
  writeFileSync(join(dir, "bin/systemctl"), `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(log)}
case "$*" in
  *disable*) exit 3 ;;
esac
exit 0
`, { mode: 0o755 });
  const removed = spawnSync(install, ["--uninstall"], {
    encoding: "utf8",
    env: {
      PATH: `${join(dir, "bin")}:/usr/bin:/bin`,
      HOME: join(dir, "home"),
      XDG_CONFIG_HOME: join(dir, "config"),
    },
  });
  assert.equal(removed.status, 3, removed.stderr);
  assert.match(removed.stderr, /removed .* but systemctl failed/);
  for (const name of unitNames) {
    assert.equal(existsSync(join(linked.dest, name)), false);
  }
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls.at(-2), `--user disable --now ${unitNames.join(" ")}`);
  assert.equal(calls.at(-1), "--user daemon-reload");
});
