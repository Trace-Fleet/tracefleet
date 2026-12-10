import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import * as live from "../demo/live-demo.mjs";
import * as load from "../demo/load-spans.mjs";
import { assertOutsideRepo, repoRoot, tracefleetStateDir } from "../demo/paths.mjs";
import { panelQueryBody, queryPanel } from "../../../ops/observability/grafana/panel-query.mjs";
import {
  createExporter,
  decodeExportLogs,
  openSpan,
  publicAttributes,
  runWorker,
  traceEnv,
} from "../src/index.js";

const script = join(repoRoot, "ops/bin/tracefleet-observability");
const grafanaIni = join(repoRoot, "ops/observability/grafana/grafana.ini");
const tempoYaml = join(repoRoot, "ops/observability/tempo/tempo.yaml");
const datasourceYaml = join(repoRoot, "ops/observability/grafana/provisioning/datasources/tempo.yaml");
const dashboardsYaml = join(repoRoot, "ops/observability/grafana/provisioning/dashboards/dashboards.yaml");
const dashboardJson = join(repoRoot, "ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json");
const pluginVersionFile = join(repoRoot, "ops/observability/grafana/tempo-plugin.version");
const pluginVersion = readFileSync(pluginVersionFile, "utf8").trim();

const watched = [
  "ops/observability/grafana/grafana.ini",
  "ops/observability/grafana/provisioning/datasources/tempo.yaml",
  "ops/observability/grafana/provisioning/dashboards/dashboards.yaml",
  "ops/observability/grafana/provisioning/dashboards/tracefleet-replay.json",
  "ops/observability/tempo/tempo.yaml",
  "ops/observability/grafana/tempo-plugin.version",
  "ops/observability/grafana/panel-query.mjs",
  "ops/bin/tracefleet-observability",
  "ops/bin/install-observability-units",
  "ops/systemd/tracefleet-tempo.service",
  "ops/systemd/tracefleet-grafana.service",
  "ops/systemd/tracefleet-live.service",
  "ops/systemd/tracefleet-observability.target",
  "packages/otel-spine/demo/live-demo.mjs",
  "packages/otel-spine/demo/load-spans.mjs",
  "packages/otel-spine/demo/paths.mjs",
  "packages/otel-spine/test/observability.test.js",
  "README.md",
  "brain/codebase/local-grafana-replay.md",
  ".gitignore",
];

function identityNeedles() {
  return [
    ["user", "email"].join("."),
    ["team", "id"].join("."),
    ["user", "id"].join("."),
  ];
}

function coerce(raw) {
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1);
  }
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null") return null;
  if (/^-?\d+$/.test(raw)) return Number(raw);
  return raw;
}

function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function parseYaml(text) {
  const lines = [];
  for (const [index, line] of text.split("\n").entries()) {
    const body = stripYamlComment(line);
    if (!body.trim()) continue;
    lines.push({ indent: body.match(/^ */)[0].length, text: body.trim(), line: index + 1 });
  }

  function parseMap(i, indent) {
    const obj = {};
    while (i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith("- ")) {
      const colon = lines[i].text.indexOf(":");
      if (colon < 0) throw new Error(`yaml:${lines[i].line}`);
      const key = lines[i].text.slice(0, colon).trim();
      const rest = lines[i].text.slice(colon + 1).trim();
      i += 1;
      if (rest === "" && i < lines.length && lines[i].indent > indent) {
        const nested = lines[i].text.startsWith("- ")
          ? parseSeq(i, lines[i].indent)
          : parseMap(i, lines[i].indent);
        obj[key] = nested.value;
        i = nested.index;
      } else {
        obj[key] = rest === "" ? null : coerce(rest);
      }
    }
    return { index: i, value: obj };
  }

  function parseSeq(i, indent) {
    const arr = [];
    while (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith("- ")) {
      const item = lines[i].text.slice(2).trim();
      i += 1;
      const colon = item.indexOf(":");
      if (colon < 0) {
        arr.push(coerce(item));
        continue;
      }
      const key = item.slice(0, colon).trim();
      const rest = item.slice(colon + 1).trim();
      const obj = { [key]: rest === "" ? null : coerce(rest) };
      if (i < lines.length && lines[i].indent > indent) {
        const nested = lines[i].text.startsWith("- ")
          ? parseSeq(i, lines[i].indent)
          : parseMap(i, lines[i].indent);
        if (rest === "") obj[key] = nested.value;
        else Object.assign(obj, nested.value);
        i = nested.index;
      }
      arr.push(obj);
    }
    return { index: i, value: arr };
  }

  if (!lines.length) return {};
  return (lines[0].text.startsWith("- ") ? parseSeq(0, lines[0].indent) : parseMap(0, lines[0].indent)).value;
}

function parseIni(text) {
  const out = {};
  let section = "default";
  out[section] = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    const sec = trimmed.match(/^\[([^\]]+)]$/);
    if (sec) {
      section = sec[1];
      out[section] ??= {};
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq < 0) throw new Error(`ini: ${trimmed}`);
    out[section][trimmed.slice(0, eq).trim()] = coerce(trimmed.slice(eq + 1).trim());
  }
  return out;
}

function ipv4s(text) {
  return text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
}

function waitFor(file, attempts = 50) {
  return new Promise((resolve, reject) => {
    let left = attempts;
    const tick = () => {
      try {
        resolve(readFileSync(file, "utf8"));
      } catch {
        left -= 1;
        if (left <= 0) reject(new Error(`missing ${file}`));
        else setTimeout(tick, 20);
      }
    };
    tick();
  });
}

function fakeBin() {
  return [
    "#!/bin/sh",
    'mkdir -p "$TRACEFLEET_STATE/captured"',
    'base=$(basename "$0")',
    'printf "%s\\n" "$PWD" > "$TRACEFLEET_STATE/captured/$base.pwd"',
    'printf "%s\\n" "$*" >> "$TRACEFLEET_STATE/captured/$base.calls"',
    'printf "%s\\n" "$*" > "$TRACEFLEET_STATE/captured/$base.argv"',
    'printf "%s\\n" "$TRACEFLEET_STATE" > "$TRACEFLEET_STATE/captured/$base.state"',
    'printf "%s\\n" "$TRACEFLEET_DASHBOARDS" > "$TRACEFLEET_STATE/captured/$base.dashboards"',
    "n=0",
    'if [ -f "$TRACEFLEET_STATE/captured/$base.count" ]; then',
    '  n=$(cat "$TRACEFLEET_STATE/captured/$base.count")',
    "fi",
    "n=$((n + 1))",
    'printf "%s\\n" "$n" > "$TRACEFLEET_STATE/captured/$base.count"',
    'if [ "$1" = "cli" ]; then',
    '  if [ "${TRACEFLEET_FAKE_PLUGIN:-}" = "fail" ]; then',
    "    exit 1",
    "  fi",
    "  dir=",
    "  prev=",
    "  ver=",
    '  for arg in "$@"; do',
    '    if [ "$prev" = "--pluginsDir" ]; then dir=$arg; fi',
    "    prev=$arg",
    "    ver=$arg",
    "  done",
    '  if [ -n "$dir" ] && [ "${TRACEFLEET_FAKE_PLUGIN:-}" != "skip" ]; then',
    '    mkdir -p "$dir/tempo"',
    '    printf \'{"type":"datasource","id":"tempo","info":{"version":"%s"}}\\n\' "$ver" > "$dir/tempo/plugin.json"',
    "  fi",
    "  exit 0",
    "fi",
    "exec sleep 120",
    "",
  ].join("\n");
}

function stageFakes(envExtra) {
  const root = mkdtempSync(join(tmpdir(), "tracefleet-obs-"));
  const bin = join(root, "bin");
  const home = join(root, "home");
  const homepath = join(root, "grafana-home");
  mkdirSync(bin);
  mkdirSync(home);
  mkdirSync(homepath);
  for (const name of ["grafana", "tempo"]) {
    writeFileSync(join(bin, name), fakeBin(), { mode: 0o755 });
  }
  const env = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: home,
    GRAFANA_HOMEPATH: homepath,
    ...envExtra,
  };
  return { root, env, homepath };
}

test("live-demo posts spans to Tempo on 4319", () => {
  assert.equal(live.DEFAULT_OTLP_ENDPOINT, "http://127.0.0.1:4319/v1/traces");
  assert.equal(String(live.DEFAULT_OTLP_ENDPOINT).includes("4318"), false);
  const text = readFileSync(new URL("../demo/live-demo.mjs", import.meta.url), "utf8");
  assert.equal(text.includes("4318"), false);
  assert.match(text, /127\.0\.0\.1:4319\/v1\/traces/);
});

test("live demo does not print process environment values", () => {
  const text = readFileSync(new URL("../demo/live-demo.mjs", import.meta.url), "utf8");
  const logs = [...text.matchAll(/console\.log\((?:`[^`]*`|"[^"]*"|'[^']*')\)/g)].map((match) => match[0]);
  assert.ok(logs.length >= 4);
  for (const line of logs) {
    assert.equal(line.includes("childEnv"), false, line);
    assert.equal(line.includes("process.env"), false, line);
    assert.equal(line.includes("TRACEPARENT"), false, line);
    assert.equal(line.includes("TRACESTATE"), false, line);
  }
});

test("demo modules import the spine", () => {
  assert.equal(typeof live.runLiveDemo, "function");
  assert.equal(typeof load.loadSpans, "function");
  assert.equal(typeof createExporter, "function");
  assert.equal(typeof decodeExportLogs, "function");
  assert.equal(typeof openSpan, "function");
  assert.equal(typeof publicAttributes, "function");
  assert.equal(typeof runWorker, "function");
  assert.equal(typeof traceEnv, "function");
  for (const rel of ["../demo/live-demo.mjs", "../demo/load-spans.mjs"]) {
    const text = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.match(text, /from "\.\.\/src\/index\.js"/);
    assert.doesNotMatch(text, /\/home\//);
    assert.doesNotMatch(text, /20261206T233926/);
  }
});

test("grafana and tempo configs parse and bind loopback", () => {
  const ini = parseIni(readFileSync(grafanaIni, "utf8"));
  const tempo = parseYaml(readFileSync(tempoYaml, "utf8"));
  const datasource = parseYaml(readFileSync(datasourceYaml, "utf8"));
  const provider = parseYaml(readFileSync(dashboardsYaml, "utf8"));
  const dashboard = JSON.parse(readFileSync(dashboardJson, "utf8"));

  assert.equal(ini.server.http_addr, "127.0.0.1");
  assert.equal(ini.server.http_port, 3001);
  assert.equal(ini.server.domain, "127.0.0.1");
  assert.equal(ini.server.protocol, "http");
  assert.equal(ini.server.root_url, "http://127.0.0.1:3001/");
  assert.equal(ini["auth.anonymous"].enabled, true);
  assert.equal(ini["auth.anonymous"].org_role, "Viewer");
  assert.equal(pluginVersion, "13.5.1");
  assert.equal(ini.plugins.preinstall_disabled, true);
  assert.equal(ini.plugins.plugin_admin_enabled, false);
  assert.equal(ini.paths.data, "$__env{TRACEFLEET_STATE}/grafana/data");
  assert.equal(ini.paths.logs, "$__env{TRACEFLEET_STATE}/grafana/logs");
  assert.equal(ini.paths.plugins, "$__env{TRACEFLEET_STATE}/grafana/plugins");
  assert.equal(ini.paths.provisioning, "$__env{TRACEFLEET_PROVISIONING}");

  assert.equal(tempo.target, "all");
  assert.equal(tempo.server.http_listen_address, "127.0.0.1");
  assert.equal(tempo.server.http_listen_port, 3200);
  assert.equal(tempo.server.grpc_listen_address, "127.0.0.1");
  assert.equal(tempo.server.grpc_listen_port, 9095);
  assert.equal(tempo.distributor.receivers.otlp.protocols.http.endpoint, "127.0.0.1:4319");
  for (const path of [
    tempo.live_store.shutdown_marker_dir,
    tempo.live_store.wal.path,
    tempo.backend_scheduler.local_work_path,
    tempo.block_builder.wal.path,
    tempo.storage.trace.wal.path,
    tempo.storage.trace.local.path,
  ]) {
    assert.match(path, /^\$\{TRACEFLEET_STATE\}\/tempo\//);
  }

  assert.equal(datasource.datasources[0].uid, "tempo");
  assert.equal(datasource.datasources[0].type, "tempo");
  assert.equal(datasource.datasources[0].url, "http://127.0.0.1:3200");
  assert.equal(datasource.datasources[0].jsonData.nodeGraph.enabled, true);
  assert.equal(provider.providers[0].options.path, "${TRACEFLEET_DASHBOARDS}");
  assert.equal(provider.providers[0].folder, "Tracefleet");

  assert.equal(dashboard.uid, "tracefleet-replay");
  assert.equal(dashboard.panels[1].id, 2);
  assert.equal(dashboard.panels[1].type, "traces");
  assert.equal(dashboard.panels[1].datasource.uid, "tempo");
  assert.equal(dashboard.panels[1].datasource.type, "tempo");
  assert.equal(dashboard.panels[1].targets[0].datasource.uid, "tempo");
  assert.equal(dashboard.panels[1].targets[0].queryType, "traceId");
  assert.equal(dashboard.panels[1].targets[0].query, "${traceId}");
  assert.equal(dashboard.templating.list[0].current.value, "c00182b3d004fe45633de82a97d9b21e");
  assert.equal(dashboard.time.from, "now-6h");
  assert.equal(dashboard.time.to, "now");
  assert.match(dashboard.panels[0].options.content, /tracefleet-observability up/);
  assert.match(dashboard.panels[0].options.content, /127\.0\.0\.1:3200/);
  assert.doesNotMatch(dashboard.panels[0].options.content, /pending\/tempo\.yaml/);
  assert.doesNotMatch(dashboard.panels[0].options.content, /Once Tempo is approved/);
  assert.doesNotMatch(dashboard.description, /approved/);
});

test("observability files bind 127.0.0.1 and omit machine paths", () => {
  const wildcard = ["0", "0", "0", "0"].join(".");
  const anyV6 = `[${":".repeat(2)}]`;
  const homePrefix = ["", "home", ""].join("/");
  const scratchStamp = "20261206T233926";
  const shipped = watched.filter((rel) => !rel.endsWith(".test.js"));
  for (const rel of shipped) {
    const text = readFileSync(join(repoRoot, rel), "utf8");
    assert.deepEqual(ipv4s(text).filter((ip) => ip !== "127.0.0.1"), [], rel);
    assert.equal(text.includes(wildcard), false, rel);
    assert.equal(text.includes(anyV6), false, rel);
    assert.equal(text.includes(homePrefix), false, rel);
    assert.equal(text.includes(scratchStamp), false, rel);
  }
  const run = readFileSync(script, "utf8");
  assert.match(run, /\$\{XDG_STATE_HOME:-\$HOME\/\.local\/state\}\/tracefleet/);
  assert.match(run, /-config\.expand-env=true/);
  assert.match(run, /grafana server/);
  assert.equal(statSync(script).mode & 0o111, 0o111);
});

test("new observability files omit identity attribute keys", () => {
  const needles = identityNeedles();
  const hits = [];
  for (const rel of watched) {
    const text = readFileSync(join(repoRoot, rel), "utf8");
    for (const needle of needles) {
      if (text.includes(needle)) hits.push(rel);
    }
  }
  assert.deepEqual(hits, []);
  const ignore = readFileSync(join(repoRoot, ".gitignore"), "utf8");
  assert.match(ignore, /ops\/observability\/\*\*\/data\//);
  assert.match(ignore, /ops\/observability\/\*\*\/logs\//);
  assert.match(ignore, /ops\/observability\/\*\*\/plugins\//);
});

test("state paths stay outside the repo", () => {
  const xdg = tracefleetStateDir({ XDG_STATE_HOME: "/var/xdg", HOME: "/var/home" });
  assert.equal(xdg, "/var/xdg/tracefleet");
  const fallback = tracefleetStateDir({ HOME: "/var/home" });
  assert.equal(fallback, "/var/home/.local/state/tracefleet");
  assert.throws(() => assertOutsideRepo(repoRoot), /refusing to write inside the repo/);
  assert.throws(() => assertOutsideRepo(join(repoRoot, "ops/observability")), /refusing to write inside the repo/);
  assert.equal(assertOutsideRepo("/tmp/tracefleet-outside"), "/tmp/tracefleet-outside");
});

test("load-spans posts scrubbed spans to loopback", async () => {
  const bodies = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push({ url: req.url, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = mkdtempSync(join(tmpdir(), "tracefleet-load-"));
  const input = join(root, "input");
  const state = join(root, "state");
  mkdirSync(input);
  const hidden = "hidden-value";
  const needle = identityNeedles()[0];
  const span = {
    traceId: "c00182b3d004fe45633de82a97d9b21e",
    spanId: "0123456789abcdef",
    parentSpanId: null,
    name: "invoke_agent worker",
    kind: "agent",
    attributes: { [needle]: hidden, "gen_ai.agent.name": "worker" },
    events: [],
    startTimeUnixNano: "1",
    endTimeUnixNano: "2",
    resource: { [needle]: hidden, "service.name": "tracefleet" },
  };
  writeFileSync(join(input, "spans.jsonl"), `${JSON.stringify(span)}\n`);
  const env = { TRACEFLEET_STATE_DIR: state, HOME: root };
  try {
    const address = server.address();
    assert.equal(address.address, "127.0.0.1");
    const result = await load.loadSpans(input, `http://127.0.0.1:${address.port}`, env);
    assert.equal(result.posted, 1);
    assert.deepEqual(result.traceIds, ["c00182b3d004fe45633de82a97d9b21e"]);
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].url, "/v1/traces");
    const posted = bodies[0].body;
    const saved = readFileSync(result.jsonlPath, "utf8");
    for (const needleKey of identityNeedles()) {
      assert.equal(posted.includes(needleKey), false);
      assert.equal(saved.includes(needleKey), false);
    }
    assert.equal(posted.includes(hidden), false);
    assert.equal(saved.includes(hidden), false);
    assert.match(saved, /invoke_agent worker/);
    assert.match(saved, /tracefleet/);
    assert.equal(statSync(result.jsonlPath).mode & 0o077, 0);
    await assert.rejects(
      () => load.loadSpans(input, "http://example.com/v1/traces", env),
      /endpoint must be loopback/,
    );
    await assert.rejects(
      () => load.loadSpans(input, "http://127.0.0.1:9", { TRACEFLEET_STATE_DIR: repoRoot, HOME: root }),
      /refusing to write inside the repo/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("run script usage and down are quiet without binaries", () => {
  const usage = spawnSync(script, [], { encoding: "utf8" });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: tracefleet-observability up/);
  const state = mkdtempSync(join(tmpdir(), "tracefleet-down-"));
  const down = spawnSync(script, ["down"], {
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", HOME: state, TRACEFLEET_STATE_DIR: state },
  });
  assert.equal(down.status, 0, down.stderr);
  assert.match(down.stdout, /grafana stopped/);
  assert.match(down.stdout, /tempo stopped/);
  const syntax = spawnSync("sh", ["-n", script], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test("up refuses to start when grafana is missing", () => {
  const root = mkdtempSync(join(tmpdir(), "tracefleet-missing-"));
  const result = spawnSync(script, ["up"], {
    encoding: "utf8",
    env: {
      PATH: root,
      HOME: root,
      TRACEFLEET_STATE_DIR: join(root, "state"),
      GRAFANA_HOMEPATH: root,
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /grafana not found/);
  assert.match(result.stderr, /sudo pacman -S --needed grafana tempo/);
  assert.equal(statSync(join(repoRoot, "ops/observability/grafana"), { throwIfNoEntry: false })?.isDirectory(), true);
  assert.throws(() => statSync(join(repoRoot, "ops/observability/grafana/data")));
});

test("up backgrounds grafana and tempo with the repo configs", { timeout: 15000 }, async () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-state-"));
  const { env, homepath } = stageFakes({ TRACEFLEET_STATE_DIR: state });
  try {
    const up = spawnSync(script, ["up"], { encoding: "utf8", env });
    assert.equal(up.status, 0, up.stderr);
    assert.match(up.stdout, /http:\/\/127\.0\.0\.1:3001\/d\/tracefleet-replay\/tracefleet-replay/);
    const tempoArgv = await waitFor(join(state, "captured/tempo.argv"));
    const grafanaArgv = await waitFor(join(state, "captured/grafana.argv"));
    assert.match(tempoArgv, /-config\.file/);
    assert.match(tempoArgv, /ops\/observability\/tempo\/tempo\.yaml/);
    assert.match(tempoArgv, /-config\.expand-env=true/);
    assert.match(grafanaArgv, /^server /);
    assert.match(grafanaArgv, /--homepath/);
    assert.match(grafanaArgv, /--config/);
    assert.match(grafanaArgv, /ops\/observability\/grafana\/grafana\.ini/);
    assert.equal(readFileSync(join(state, "captured/grafana.pwd"), "utf8").trim(), homepath);
    assert.equal(readFileSync(join(state, "captured/tempo.pwd"), "utf8").trim(), join(state, "tempo"));
    assert.equal(readFileSync(join(state, "captured/tempo.state"), "utf8").trim(), state);
    assert.match(readFileSync(join(state, "captured/grafana.dashboards"), "utf8").trim(), /ops\/observability\/grafana\/provisioning\/dashboards$/);
    const calls = readFileSync(join(state, "captured/grafana.calls"), "utf8").trim().split("\n");
    assert.equal(calls.filter((line) => line.startsWith("cli ")).length, 1);
    assert.match(calls[0], new RegExp(`plugins install tempo ${pluginVersion}$`));
    assert.match(calls[0], /--pluginsDir \S+\/grafana\/plugin-stage\./);
    const installed = JSON.parse(readFileSync(join(state, "grafana/plugins/tempo/plugin.json"), "utf8"));
    assert.equal(installed.id, "tempo");
    assert.equal(installed.type, "datasource");
    assert.equal(installed.info.version, pluginVersion);
    const again = spawnSync(script, ["up"], { encoding: "utf8", env });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /already running/);
    assert.equal(readFileSync(join(state, "captured/tempo.count"), "utf8").trim(), "1");
    const callsAfter = readFileSync(join(state, "captured/grafana.calls"), "utf8").trim().split("\n");
    assert.equal(callsAfter.filter((line) => line.startsWith("cli ")).length, 1);
    const pid = readFileSync(join(state, "run/tempo.pid"), "utf8").trim().split(/\s+/)[0];
    assert.equal(spawnSync("kill", ["-0", pid]).status, 0);
    const down = spawnSync(script, ["down"], { encoding: "utf8", env });
    assert.equal(down.status, 0, down.stderr);
    assert.notEqual(spawnSync("kill", ["-0", pid]).status, 0);
  } finally {
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("up uses the XDG state directory by default", { timeout: 15000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "tracefleet-xdg-"));
  const xdg = join(root, "xdg");
  const { env } = stageFakes({ XDG_STATE_HOME: xdg, HOME: join(root, "home") });
  try {
    const up = spawnSync(script, ["up"], { encoding: "utf8", env });
    assert.equal(up.status, 0, up.stderr);
    const state = await waitFor(join(xdg, "tracefleet/captured/tempo.state"));
    assert.equal(state.trim(), join(xdg, "tracefleet"));
  } finally {
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("up --foreground stops when the processes exit", { timeout: 15000 }, async () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-fg-"));
  const { env } = stageFakes({ TRACEFLEET_STATE_DIR: state });
  const child = spawn(script, ["up", "--foreground"], { env });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  try {
    for (let i = 0; i < 50 && !stdout.includes("tracefleet-replay"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.match(stdout, /tracefleet-replay/);
    const down = spawnSync(script, ["down"], { encoding: "utf8", env });
    assert.equal(down.status, 0, down.stderr);
    const code = await new Promise((resolve) => child.once("close", resolve));
    assert.equal(code, 0, stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("up --foreground leaves an already running stack up", { timeout: 15000 }, () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-fg-again-"));
  const { env } = stageFakes({ TRACEFLEET_STATE_DIR: state });
  try {
    const up = spawnSync(script, ["up"], { encoding: "utf8", env });
    assert.equal(up.status, 0, up.stderr);
    const pid = readFileSync(join(state, "run/tempo.pid"), "utf8").trim().split(/\s+/)[0];
    const again = spawnSync(script, ["up", "--foreground"], { encoding: "utf8", env });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /already running/);
    assert.equal(spawnSync("kill", ["-0", pid]).status, 0);
    assert.equal(readFileSync(join(state, "captured/tempo.count"), "utf8").trim(), "1");
  } finally {
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("up --foreground stops a process still inside startup", { timeout: 15000 }, async () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-inflight-"));
  const { env } = stageFakes({
    TRACEFLEET_STATE_DIR: state,
    TRACEFLEET_START_SETTLE: "2",
  });
  const child = spawn(script, ["up", "--foreground"], { env });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  let tempoPid = "";
  try {
    tempoPid = (await waitFor(join(state, "run/tempo.pid"))).trim().split(/\s+/)[0];
    child.kill("SIGHUP");
    const code = await new Promise((resolve) => child.once("close", resolve));
    assert.equal(code, 0, stderr);
    assert.notEqual(spawnSync("kill", ["-0", tempoPid]).status, 0);
    assert.equal(existsSync(join(state, "run/tempo.pid")), false);
    assert.equal(existsSync(join(state, "run/grafana.pid")), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    if (tempoPid) spawnSync("kill", ["-9", tempoPid]);
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("up --foreground stops its processes on SIGHUP", { timeout: 15000 }, async () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-hup-"));
  const { env } = stageFakes({ TRACEFLEET_STATE_DIR: state });
  const child = spawn(script, ["up", "--foreground"], { env });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  let tempoPid = "";
  let grafanaPid = "";
  try {
    tempoPid = (await waitFor(join(state, "run/tempo.pid"))).trim().split(/\s+/)[0];
    grafanaPid = (await waitFor(join(state, "run/grafana.pid"))).trim().split(/\s+/)[0];
    child.kill("SIGHUP");
    const code = await new Promise((resolve) => child.once("close", resolve));
    assert.equal(code, 0, stderr);
    assert.notEqual(spawnSync("kill", ["-0", tempoPid]).status, 0);
    assert.notEqual(spawnSync("kill", ["-0", grafanaPid]).status, 0);
    assert.equal(existsSync(join(state, "run/tempo.pid")), false);
    assert.equal(existsSync(join(state, "run/grafana.pid")), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    if (tempoPid) spawnSync("kill", ["-9", tempoPid]);
    if (grafanaPid) spawnSync("kill", ["-9", grafanaPid]);
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("missing grafana homepath names the directory", () => {
  const root = mkdtempSync(join(tmpdir(), "tracefleet-home-"));
  const bin = join(root, "bin");
  const missing = join(root, "missing-homepath");
  mkdirSync(bin);
  writeFileSync(join(bin, "grafana"), "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
  writeFileSync(join(bin, "tempo"), "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
  const result = spawnSync(script, ["up"], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: root,
      GRAFANA_HOMEPATH: missing,
      TRACEFLEET_STATE_DIR: join(root, "state"),
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(missing.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(existsSync(join(root, "state/run/tempo.pid")), false);
});

test("a failed grafana start stops tempo and removes its pidfile", { timeout: 15000 }, () => {
  const root = mkdtempSync(join(tmpdir(), "tracefleet-fail-"));
  const bin = join(root, "bin");
  const state = join(root, "state");
  const homepath = join(root, "grafana-home");
  mkdirSync(bin);
  mkdirSync(homepath);
  writeFileSync(join(bin, "tempo"), [
    "#!/bin/sh",
    'mkdir -p "$TRACEFLEET_STATE/captured"',
    'printf "%s\\n" "$$" > "$TRACEFLEET_STATE/captured/tempo.pid"',
    "exec sleep 120",
    "",
  ].join("\n"), { mode: 0o755 });
  writeFileSync(join(bin, "grafana"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const env = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: join(root, "home"),
    GRAFANA_HOMEPATH: homepath,
    TRACEFLEET_STATE_DIR: state,
  };
  const up = spawnSync(script, ["up"], { encoding: "utf8", env });
  let tempoPid = "";
  try {
    assert.notEqual(up.status, 0, up.stdout + up.stderr);
    tempoPid = readFileSync(join(state, "captured/tempo.pid"), "utf8").trim();
    assert.notEqual(tempoPid, "");
    assert.notEqual(spawnSync("kill", ["-0", tempoPid]).status, 0);
    assert.equal(existsSync(join(state, "run/tempo.pid")), false);
    assert.equal(existsSync(join(state, "run/grafana.pid")), false);
  } finally {
    if (tempoPid) spawnSync("kill", ["-9", tempoPid]);
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("down does not signal a reused pid", () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-reuse-"));
  mkdirSync(join(state, "run"), { recursive: true });
  const sleeper = spawn("sleep", ["120"]);
  const pid = String(sleeper.pid);
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19];
    assert.notEqual(start, "1");
    writeFileSync(join(state, "run/grafana.pid"), `${pid} 1\n`);
    writeFileSync(join(state, "run/tempo.pid"), `${pid} 1\n`);
    const down = spawnSync(script, ["down"], {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", HOME: state, TRACEFLEET_STATE_DIR: state },
    });
    assert.equal(down.status, 0, down.stderr);
    assert.equal(spawnSync("kill", ["-0", pid]).status, 0);
  } finally {
    if (sleeper.exitCode === null) sleeper.kill("SIGTERM");
  }
});

function listen(handler) {
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function close(server) {
  if (typeof server.closeAllConnections === "function") server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

function spawnScript(args, env) {
  return new Promise((resolve) => {
    const child = spawn(script, args, { env });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("ensure-plugin is a no-op when the pinned tempo plugin is present and fails when it stays missing", () => {
  const present = mkdtempSync(join(tmpdir(), "tracefleet-plugin-present-"));
  const presentEnv = stageFakes({ TRACEFLEET_STATE_DIR: present }).env;
  const pluginDir = join(present, "grafana/plugins/tempo");
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, "plugin.json"), `${JSON.stringify({
    type: "datasource",
    name: "Tempo",
    id: "tempo",
    info: { version: pluginVersion },
  }, null, 2)}\n`);
  const skipped = spawnSync(script, ["ensure-plugin"], { encoding: "utf8", env: presentEnv });
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(existsSync(join(present, "captured/grafana.calls")), false);

  const missing = mkdtempSync(join(tmpdir(), "tracefleet-plugin-missing-"));
  const missingEnv = stageFakes({ TRACEFLEET_STATE_DIR: missing, TRACEFLEET_FAKE_PLUGIN: "skip" }).env;
  const failed = spawnSync(script, ["ensure-plugin"], { encoding: "utf8", env: missingEnv });
  assert.notEqual(failed.status, 0, failed.stdout);
  assert.match(failed.stderr, new RegExp(`tempo plugin ${pluginVersion} is not installed`));
  assert.equal(existsSync(join(missing, "grafana/plugins/tempo/plugin.json")), false);
  const attempted = readFileSync(join(missing, "captured/grafana.calls"), "utf8");
  assert.match(attempted, new RegExp(`plugins install tempo ${pluginVersion}`));
});

test("a failed tempo install leaves the plugin that is already installed", () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-plugin-keep-"));
  const { env } = stageFakes({ TRACEFLEET_STATE_DIR: state, TRACEFLEET_FAKE_PLUGIN: "fail" });
  const pluginJson = join(state, "grafana/plugins/tempo/plugin.json");
  mkdirSync(dirname(pluginJson), { recursive: true });
  writeFileSync(pluginJson, `${JSON.stringify({
    type: "datasource",
    name: "Tempo",
    id: "tempo",
    info: { version: "0.0.1" },
  }, null, 2)}\n`);
  const failed = spawnSync(script, ["ensure-plugin"], { encoding: "utf8", env });
  assert.notEqual(failed.status, 0, failed.stdout);
  assert.match(failed.stderr, /install failed/);
  assert.equal(JSON.parse(readFileSync(pluginJson, "utf8")).info.version, "0.0.1");
  assert.equal(existsSync(join(state, "grafana/plugins/tempo.prev")), false);
});

test("ensure-plugin does not start grafana while a server is recorded", async () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-plugin-nostart-"));
  const { env } = stageFakes({ TRACEFLEET_STATE_DIR: state });
  const pluginJson = join(state, "grafana/plugins/tempo/plugin.json");
  mkdirSync(dirname(pluginJson), { recursive: true });
  mkdirSync(join(state, "run"), { recursive: true });
  writeFileSync(pluginJson, `${JSON.stringify({
    type: "datasource",
    name: "Tempo",
    id: "tempo",
    info: { version: "0.0.1" },
  }, null, 2)}\n`);
  const sleeper = spawn("sleep", ["120"]);
  const oldPid = String(sleeper.pid);
  try {
    const stat = readFileSync(`/proc/${oldPid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19];
    const pidFile = join(state, "run/grafana.pid");
    writeFileSync(pidFile, `${oldPid} ${start}\n`);
    const result = spawnSync(script, ["ensure-plugin"], { encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes("grafana stopped"), false);
    assert.equal(readFileSync(pidFile, "utf8"), `${oldPid} ${start}\n`);
    assert.equal(spawnSync("kill", ["-0", oldPid]).status, 0);
    assert.equal(JSON.parse(readFileSync(pluginJson, "utf8")).info.version, pluginVersion);
    const calls = readFileSync(join(state, "captured/grafana.calls"), "utf8").trim().split("\n");
    assert.deepEqual(calls.filter((line) => line.startsWith("server ")), []);
    assert.equal(calls.filter((line) => line.startsWith("cli ")).length, 1);
  } finally {
    if (sleeper.exitCode === null) sleeper.kill("SIGTERM");
  }
});

test("up restarts a running grafana after the tempo plugin is replaced", { timeout: 15000 }, async () => {
  const state = mkdtempSync(join(tmpdir(), "tracefleet-plugin-restart-"));
  const { env } = stageFakes({ TRACEFLEET_STATE_DIR: state });
  const pluginJson = join(state, "grafana/plugins/tempo/plugin.json");
  mkdirSync(dirname(pluginJson), { recursive: true });
  mkdirSync(join(state, "run"), { recursive: true });
  writeFileSync(pluginJson, `${JSON.stringify({
    type: "datasource",
    name: "Tempo",
    id: "tempo",
    info: { version: "0.0.1" },
  }, null, 2)}\n`);
  const sleeper = spawn("sleep", ["120"]);
  const oldPid = String(sleeper.pid);
  try {
    const stat = readFileSync(`/proc/${oldPid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19];
    writeFileSync(join(state, "run/grafana.pid"), `${oldPid} ${start}\n`);
    const up = spawnSync(script, ["up"], { encoding: "utf8", env });
    assert.equal(up.status, 0, `${up.stderr}\n${up.stdout}`);
    assert.match(up.stdout, /grafana stopped/);
    await new Promise((resolve) => {
      if (sleeper.exitCode !== null || sleeper.signalCode !== null) resolve();
      else sleeper.once("close", resolve);
    });
    assert.equal(sleeper.exitCode, null);
    assert.equal(sleeper.signalCode, "SIGTERM");
    const newPid = readFileSync(join(state, "run/grafana.pid"), "utf8").trim().split(/\s+/)[0];
    assert.notEqual(newPid, oldPid);
    assert.equal(spawnSync("kill", ["-0", newPid]).status, 0);
    assert.equal(JSON.parse(readFileSync(pluginJson, "utf8")).info.version, pluginVersion);
    const calls = readFileSync(join(state, "captured/grafana.calls"), "utf8").trim().split("\n");
    assert.equal(calls.filter((line) => line.startsWith("cli ")).length, 1);
    assert.match(calls.at(-1), /^server /);
  } finally {
    if (sleeper.exitCode === null) sleeper.kill("SIGTERM");
    spawnSync(script, ["down"], { encoding: "utf8", env });
  }
});

test("verify posts the stored dashboard target and fails when the tempo plugin is missing", async () => {
  const dashboard = JSON.parse(readFileSync(dashboardJson, "utf8"));
  const traceId = "c127538b14ad51a62ee9b36b8e282d22";
  const now = Date.parse("2026-12-09T21:00:00.000Z");
  const built = panelQueryBody(dashboard, traceId, now);
  assert.equal(built.queries[0].queryType, dashboard.panels[1].targets[0].queryType);
  assert.equal(built.queries[0].queryType, "traceId");
  assert.equal(built.queries[0].query, traceId);
  assert.equal(built.queries[0].datasource.uid, "tempo");
  assert.equal(built.queries[0].limit, dashboard.panels[1].targets[0].limit);
  assert.equal(built.from, String(now - 6 * 60 * 60 * 1000));
  assert.equal(built.to, String(now));

  let seen = null;
  const server = await listen((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      seen = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const missing = seen?.queries?.[0]?.queryType !== "traceId";
      const status = missing ? 400 : 500;
      const error = missing
        ? "invalid TraceQL query: unexpected IDENTIFIER"
        : "Unable to find datasource plugin";
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ results: { A: { status, error } } }));
    });
  });
  try {
    const address = server.address();
    const result = await spawnScript(["verify", traceId], {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: mkdtempSync(join(tmpdir(), "tracefleet-verify-")),
      TRACEFLEET_GRAFANA_URL: `http://127.0.0.1:${address.port}`,
    });
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, /Unable to find datasource plugin/);
    assert.equal(seen.queries[0].queryType, "traceId");
    assert.equal(seen.queries[0].query, traceId);
    assert.equal(seen.queries[0].datasource.uid, "tempo");
    assert.deepEqual(Object.keys(seen.queries[0]).sort(), Object.keys(dashboard.panels[1].targets[0]).sort());
  } finally {
    await close(server);
  }
});

test("verify accepts spans from the stored target and a traceql target fails", async () => {
  const dashboard = JSON.parse(readFileSync(dashboardJson, "utf8"));
  const traceId = "c127538b14ad51a62ee9b36b8e282d22";
  const rows = Array.from({ length: 5 }, () => traceId);
  const server = await listen((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (body.queries[0].queryType !== "traceId") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({
          results: { A: { status: 400, error: "invalid TraceQL query: unexpected IDENTIFIER" } },
        }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        results: {
          A: {
            status: 200,
            frames: [{ data: { values: [rows, rows] } }],
          },
        },
      }));
    });
  });
  try {
    const address = server.address();
    const grafanaUrl = `http://127.0.0.1:${address.port}`;
    const ok = await queryPanel({ grafanaUrl, dashboard, traceId });
    assert.equal(ok.count, 5);
    const broken = structuredClone(dashboard);
    broken.panels[1].targets[0].queryType = "traceql";
    await assert.rejects(
      () => queryPanel({ grafanaUrl, dashboard: broken, traceId }),
      /invalid TraceQL query/,
    );
    const result = await spawnScript(["verify", traceId], {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: mkdtempSync(join(tmpdir(), "tracefleet-verify-ok-")),
      TRACEFLEET_GRAFANA_URL: grafanaUrl,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /spans=5/);
  } finally {
    await close(server);
  }
});

test("comment check accepts the new observability sources", () => {
  const checker = fileURLToPath(new URL("../../../tools/check-comments.js", import.meta.url));
  const result = spawnSync(process.execPath, [checker, ...watched.map((rel) => join(repoRoot, rel))], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});
