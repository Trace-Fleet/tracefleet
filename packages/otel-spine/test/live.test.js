import { execFileSync, spawn } from "node:child_process";
import { closeSync, fstatSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_LOG_PORT, grafanaTraceUrl, settleSpanStatus, startLive } from "../demo/live-server.mjs";

const otherCollectorPort = Number("43" + "18");
import { defaultFixtureDir, loadFixture } from "../src/replay.js";
import { defaultStyle } from "../demo/accessibility.mjs";

const packageDir = dirname(fileURLToPath(new URL(".", import.meta.url)));
const liveScript = join(packageDir, "demo", "live.mjs");
const chain = [
  "invoke_agent chief-of-staff",
  "subagent worker",
  "invoke_agent worker",
  "chat grok-4.7",
  "execute_tool run_terminal_command",
];

function needles() {
  return [
    ["user", "email"].join("."),
    ["team", "id"].join("."),
    ["user", "id"].join("."),
  ];
}

function assertClean(label, text) {
  for (const needle of needles()) {
    assert.equal(text.includes(needle), false, `${label} leaked an identity attribute`);
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function fixturePids() {
  const found = [];
  let entries = [];
  try {
    entries = readdirSync("/proc");
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const cmd = readFileSync(join("/proc", entry, "cmdline"), "utf8");
      if (cmd.includes("fixture-worker.mjs")) found.push(Number(entry));
    } catch {
      continue;
    }
  }
  return found;
}

function readOpened(file) {
  const fd = openSync(file, "r");
  try {
    return { mode: fstatSync(fd).mode, text: readFileSync(fd, "utf8") };
  } finally {
    closeSync(fd);
  }
}

function walkJsonl(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkJsonl(full, out);
    else if (entry.name === "spans.jsonl") out.push(full);
  }
  return out;
}

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function close(server) {
  if (typeof server.closeAllConnections === "function") server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

function sseParser(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const pending = [];
  let reads = 0;
  return {
    reads() {
      return reads;
    },
    async next() {
      while (pending.length === 0) {
        const { value, done } = await reader.read();
        if (done) throw new Error("sse closed");
        reads += 1;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const line = raw.split("\n").find((item) => item.startsWith("data: "));
          if (!line) continue;
          pending.push(JSON.parse(line.slice("data: ".length)));
        }
      }
      return pending.shift();
    },
    cancel() {
      return reader.cancel();
    },
  };
}

function walkChain(spans) {
  const roots = spans.filter((span) => !span.parentSpanId);
  assert.equal(roots.length, 1);
  const names = [];
  let current = roots[0];
  const seen = new Set();
  while (current) {
    assert.equal(seen.has(current.spanId), false);
    seen.add(current.spanId);
    names.push(current);
    const children = spans.filter((span) => span.parentSpanId === current.spanId);
    assert.ok(children.length <= 1, current.name);
    current = children[0];
  }
  assert.equal(seen.size, spans.length);
  return names;
}

test("the grok log receiver does not default to the other collector port", () => {
  assert.equal(DEFAULT_LOG_PORT, 0);
  assert.notEqual(DEFAULT_LOG_PORT, otherCollectorPort);
});

test("a non-loopback export endpoint is rejected", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-reject-"));
  try {
    await assert.rejects(
      () => startLive({
        port: 0,
        stateDir,
        backend: "fixture",
        otlpEndpoint: "http://example.com/v1/traces",
      }),
      /loopback/,
    );
    await assert.rejects(
      () => startLive({
        port: 0,
        stateDir,
        backend: "fixture",
        env: { ...process.env, TRACEFLEET_OTLP_ENDPOINT: "http://8.8.8.8/v1/traces" },
      }),
      /loopback/,
    );
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a malformed run body returns a fixed message", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-bad-"));
  let live;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      otlpEndpoint: null,
    });
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    const body = await posted.json();
    assert.equal(posted.status, 400);
    assert.equal(body.error, "bad request");
    assert.equal(Object.hasOwn(body, "stack"), false);
  } finally {
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("the page loads the accessibility module from its own origin", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-a11y-"));
  let live;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      otlpEndpoint: null,
    });
    const page = await fetch(live.url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.equal(page.headers.get("cache-control"), "no-cache");
    assert.match(html, /<script type="module">/);
    assert.match(html, /<script type="module" async blocking="render">/);
    assert.ok(html.includes(`<style id="a11y-defaults">${defaultStyle()}</style>`), "page lacks the default palette style");
    assert.ok(html.indexOf('id="a11y-defaults"') < html.indexOf("<body>"), "default palette style is not in the head");
    assert.match(html, /from "\/accessibility\.mjs"/);
    assert.match(html, /id="a11y-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="a11y-panel"/);
    assert.match(html, /<section id="a11y-panel" hidden aria-labelledby="a11y-title">/);
    assert.match(html, />Display &amp; Accessibility</);
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write"]) {
      assert.equal(html.includes(sink), false, `page uses ${sink}`);
    }
    assert.equal(/https?:\/\/(?!127\.0\.0\.1:3001\/)/.test(html), false, "page references an external URL");

    const module = await fetch(`${live.url}accessibility.mjs`);
    const body = await module.text();
    assert.equal(module.status, 200);
    assert.equal(module.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(module.headers.get("x-content-type-options"), "nosniff");
    assert.equal(module.headers.get("cache-control"), "no-cache");
    assert.equal(Number(module.headers.get("content-length")), Buffer.byteLength(body));
    assert.equal(body, readFileSync(join(packageDir, "demo", "accessibility.mjs"), "utf8"));
  } finally {
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a fixture gap does not delay the first record", { timeout: 10000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-gap-"));
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureGapMs: 1500,
      otlpEndpoint: null,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const started = Date.now();
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "gap", backend: "fixture" }),
    });
    assert.equal(posted.status, 202);
    let sawRecord = false;
    while (Date.now() - started < 700) {
      const msg = await parser.next();
      if (msg.type === "span" && msg.span.name === "invoke_agent worker" && msg.span.durationMs != null) {
        sawRecord = true;
        break;
      }
    }
    assert.equal(sawRecord, true);
    assert.ok(Date.now() - started < 700);
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a bad fixture line fails the run and leaves the server up", { timeout: 10000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-bad-worker-"));
  const worker = join(stateDir, "bad-worker.mjs");
  writeFileSync(worker, "process.stdout.write(\"not-json\\n\");\nsetInterval(() => {}, 1000);\n");
  const rejections = [];
  const onReject = (error) => rejections.push(error);
  process.on("unhandledRejection", onReject);
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: null,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "bad", backend: "fixture" }),
    });
    assert.equal(posted.status, 202);
    let terminal = null;
    while (!terminal) {
      const msg = await parser.next();
      if (msg.type === "run" && msg.status !== "running") terminal = msg;
    }
    assert.equal(terminal.status, "error");
    assert.equal(terminal.traceId.length, 32);
    await delay(50);
    assert.deepEqual(rejections, []);
    const health = await fetch(`${live.url}health`);
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.deepEqual(body.workers, []);
  } finally {
    process.removeListener("unhandledRejection", onReject);
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

function rawStatus(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method: "GET" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
}

test("a fixture error burst raises a provider flag, span event, and incident file", { timeout: 15000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-degrade-"));
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureGapMs: 0,
      otlpEndpoint: null,
      env: { ...process.env, TRACEFLEET_DEGRADE: "error_burst" },
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "degrade", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let flag = null;
    let terminal = null;
    while (!terminal) {
      const msg = await parser.next();
      if (msg.type === "degradation") {
        flag = (msg.items || []).find((item) => item.classification === "provider" && item.kind === "error_burst");
      }
      if (msg.type === "run" && msg.runId === accepted.runId && msg.status !== "running") terminal = msg;
    }
    assert.ok(flag);
    assert.equal(flag.provider, "xai");
    assert.equal(flag.count >= 3, true);
    const link = new URL(flag.link);
    assert.equal(link.origin, "http://127.0.0.1:3001");
    assert.equal(link.searchParams.get("var-traceId"), accepted.traceId);
    const from = Number(link.searchParams.get("from"));
    const to = Number(link.searchParams.get("to"));
    assert.equal(to - from, flag.windowEnd - flag.windowStart + 10_000);
    assert.equal(flag.download, `/runs/${accepted.runId}/incidents/${flag.download.split("/").at(-1)}`);
    const files = walkJsonl(stateDir);
    const opened = files.map((file) => readOpened(file));
    const jsonl = opened.map((item) => item.text).join("\n");
    assert.equal(jsonl.includes("tracefleet.provider.degraded"), true);
    assert.equal(jsonl.includes("tracefleet.degradation.link"), true);
    assert.equal(jsonl.includes("tracefleet.degradation.provider"), true);
    const incidentPath = join(stateDir, "live", accepted.runId, "incidents", `${flag.download.split("/").at(-1)}.json`);
    const incidentFile = readOpened(incidentPath);
    assert.equal(incidentFile.mode & 0o077, 0);
    const incident = JSON.parse(incidentFile.text);
    assert.equal(incident.traceId, accepted.traceId);
    assert.equal(incident.provider, "xai");
    assert.equal(incident.kind, "error_burst");
    assert.equal(incident.classification, "provider");
    assert.equal(incident.link, flag.link);
    assert.ok(incident.spanIds.length >= 1);
    assert.ok(incident.lines.some((line) => line.includes("tracefleet.provider.degraded")));
    assertClean("incident", incidentFile.text + jsonl + JSON.stringify(flag));
    const downloaded = await fetch(new URL(flag.download, live.url));
    assert.equal(downloaded.status, 200);
    const body = await downloaded.json();
    assert.equal(body.id, incident.id);
    const traversal = await rawStatus(live.port, `/runs/${accepted.runId}/incidents/../../etc/passwd`);
    assert.equal(traversal, 404);
    const foreign = await fetch(new URL(`/runs/${"ab".repeat(8)}/incidents/${"cd".repeat(8)}`, live.url));
    assert.equal(foreign.status, 404);
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a state directory inside the repo is rejected", async () => {
  await assert.rejects(
    () => startLive({
      port: 0,
      stateDir: packageDir,
      backend: "fixture",
      otlpEndpoint: null,
    }),
    /refusing to write inside the repo/,
  );
});

test("fixture runs stream a nested trace and export each span to loopback", { timeout: 20000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-"));
  const bodies = [];
  const sink = await listen((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  const sinkPort = sink.address().port;
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      logPort: 0,
      stateDir,
      backend: "fixture",
      fixtureGapMs: 40,
      otlpEndpoint: `http://127.0.0.1:${sinkPort}/v1/traces`,
    });
    assert.equal(live.address, "127.0.0.1");
    assert.notEqual(live.logPort, otherCollectorPort);
    const page = await fetch(live.url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, />Run</);
    assert.match(html, /fixture/);
    const health = await fetch(`${live.url}health`).then((response) => response.json());
    assert.equal(health.address, "127.0.0.1");
    assert.equal(health.backend, "fixture");
    assert.notEqual(health.logPort, otherCollectorPort);

    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    assert.equal(hello.backend, "fixture");
    assert.equal(hello.export, true);
    assert.notEqual(hello.logPort, otherCollectorPort);

    const traces = [];
    let seen = JSON.stringify(hello);
    for (const prompt of ["echo tracefleet-demo", "second trace"]) {
      const readsAtStart = parser.reads();
      const posted = await fetch(`${live.url}runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, backend: "fixture" }),
      });
      const body = await posted.json();
      assert.equal(posted.status, 202, JSON.stringify(body));
      const spans = new Map();
      let output = "";
      let terminal = null;
      let spanEvents = 0;
      let firstSpanRead = null;
      while (!terminal) {
        const msg = await parser.next();
        seen += JSON.stringify(msg);
        if (msg.type === "hello" || msg.type === "snapshot") continue;
        if (msg.type === "span" && msg.runId === body.runId) {
          spans.set(msg.span.spanId, msg.span);
          spanEvents += 1;
          if (firstSpanRead == null) firstSpanRead = parser.reads();
        }
        if (msg.type === "output" && msg.runId === body.runId) output += msg.text;
        if (msg.type === "run" && msg.runId === body.runId && msg.status !== "running") {
          terminal = msg;
          assert.ok(spanEvents > 1, `span events before completion: ${spanEvents}`);
          assert.ok(parser.reads() > firstSpanRead, "span events arrived in an earlier read than completion");
          assert.ok(parser.reads() > readsAtStart);
        }
      }
      assert.equal(terminal.status, "done");
      assert.equal(terminal.traceId, body.traceId);
      assert.equal(terminal.grafanaUrl, grafanaTraceUrl(terminal.traceId));
      assert.match(output, new RegExp(prompt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(output, /run_terminal_command ok/);
      const rows = walkChain([...spans.values()]);
      assert.deepEqual(rows.map((span) => span.name), chain);
      for (const span of rows) {
        assert.equal(span.traceId, terminal.traceId);
        assert.equal(span.status, "ok");
      }
      let parent = null;
      for (const span of rows) {
        assert.equal(span.parentSpanId, parent ? parent.spanId : null);
        assert.equal(span.parentName, parent ? parent.name : null);
        parent = span;
      }
      assert.equal(rows.at(-1).attributes["gen_ai.tool.name"], "run_terminal_command");
      traces.push(terminal.traceId);
    }
    assert.equal(new Set(traces).size, 2);

    const posted = bodies.map((text) => JSON.parse(text));
    const exported = posted.map((item) => item.resourceSpans[0].scopeSpans[0].spans[0]);
    for (const traceId of traces) {
      const mine = exported.filter((span) => span.traceId === traceId);
      assert.equal(mine.length, chain.length);
      assert.deepEqual(mine.map((span) => span.name).sort(), [...chain].sort());
    }
    const files = walkJsonl(stateDir);
    assert.equal(files.length, 2);
    const opened = files.map((file) => readOpened(file));
    const raw = [
      html,
      seen,
      JSON.stringify(traces),
      bodies.join("\n"),
      ...opened.map((item) => item.text),
    ].join("\n");
    assertClean("live output", raw);
    for (const item of opened) {
      assert.equal(item.mode & 0o077, 0);
      const lines = item.text.trim().split("\n").map((line) => JSON.parse(line));
      assert.equal(lines.length, chain.length);
      assert.equal(new Set(lines.map((line) => line.traceId)).size, 1);
      assert.equal(lines.every((line) => line.status.code === "ok"), true);
    }
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    await close(sink);
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("SIGTERM during a fixture run leaves no worker and records an error", { timeout: 15000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-stop-"));
  const env = { ...process.env, TRACEFLEET_STATE_DIR: stateDir };
  delete env.TRACEFLEET_OTLP_ENDPOINT;
  delete env.TRACEFLEET_LOG_PORT;
  delete env.TRACEFLEET_LIVE_BACKEND;
  delete env.TRACEFLEET_FIXTURE_GAP_MS;
  const child = spawn(process.execPath, [
    liveScript,
    "--port",
    "0",
    "--backend",
    "fixture",
    "--fixture-gap-ms",
    "8000",
  ], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString("utf8");
  });
  try {
    let port = null;
    for (let i = 0; i < 50 && port == null; i += 1) {
      const match = /listening 127\.0\.0\.1:(\d+)/.exec(output);
      if (match) port = Number(match[1]);
      else await delay(20);
    }
    assert.ok(port, output);
    const posted = await fetch(`http://127.0.0.1:${port}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "cancel me", backend: "fixture" }),
    });
    assert.equal(posted.status, 202, await posted.text());
    let worker = null;
    for (let i = 0; i < 50 && worker == null; i += 1) {
      const health = await fetch(`http://127.0.0.1:${port}/health`).then((response) => response.json());
      if (health.workers.length > 0) worker = health.workers[0];
      else await delay(20);
    }
    assert.ok(worker, output);
    assert.equal(alive(worker), true);
    assert.ok(fixturePids().includes(worker));
    child.kill("SIGTERM");
    const code = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(code, 0, output);
    for (let i = 0; i < 20 && (alive(worker) || fixturePids().length > 0); i += 1) {
      await delay(50);
    }
    assert.equal(alive(worker), false);
    assert.equal(fixturePids().includes(worker), false);
    const files = walkJsonl(stateDir);
    assert.equal(files.length, 1);
    const text = readFileSync(files[0], "utf8");
    assert.match(text, /"code":"error"/);
    assert.match(text, /cancelled/);
    assertClean("cancelled jsonl", text);
  } finally {
    if (child.exitCode == null && !child.signalCode) child.kill("SIGKILL");
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("settleSpanStatus leaves a finished span alone", () => {
  const ok = { status: { code: "ok" } };
  const error = { status: { code: "error", message: "tool failed" } };
  const open = {};
  settleSpanStatus(ok, "cancelled", "cancelled");
  settleSpanStatus(error, "done");
  settleSpanStatus(open, "cancelled", "cancelled");
  assert.deepEqual(ok.status, { code: "ok" });
  assert.deepEqual(error.status, { code: "error", message: "tool failed" });
  assert.deepEqual(open.status, { code: "error", message: "cancelled" });
  const done = {};
  settleSpanStatus(done, "done", "ignored");
  assert.deepEqual(done.status, { code: "ok" });
});

test("a span that already finished keeps its status when the run is cancelled", { timeout: 10000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-status-"));
  const worker = join(stateDir, "hang-worker.mjs");
  const time = `${Date.now()}000000`;
  writeFileSync(worker, `process.stdout.write(${JSON.stringify(`${JSON.stringify({
    eventName: "grok_code.tool_result",
    sequence: 1,
    timeUnixNano: time,
    sessionId: "session",
    promptId: "prompt",
    toolUseId: "tool",
    attributes: { tool_name: "run_terminal_command", success: true },
  })}\n`)});\nsetInterval(() => {}, 1000);\n`);
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: null,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "status", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let closed = null;
    while (!closed) {
      const msg = await parser.next();
      if (msg.type === "span" && msg.runId === accepted.runId && msg.span.status === "ok" && msg.span.attributes["gen_ai.tool.name"] === "run_terminal_command") {
        closed = msg.span;
      }
    }
    assert.equal(closed.status, "ok");
    await live.shutdown();
    live = null;
    const files = walkJsonl(stateDir);
    assert.equal(files.length, 1);
    const lines = readFileSync(files[0], "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const tool = lines.find((line) => line.attributes["gen_ai.tool.name"] === "run_terminal_command");
    const root = lines.find((line) => line.name === "invoke_agent chief-of-staff");
    assert.equal(tool.status.code, "ok");
    assert.equal(root.status.code, "error");
    assert.equal(root.status.message, "cancelled");
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

function nano(ms) {
  return (BigInt(ms) * 1000000n).toString();
}

function toolRecord(ms, name, sequence) {
  return {
    eventName: "grok_code.tool_result",
    sequence,
    timeUnixNano: nano(ms),
    sessionId: "session",
    promptId: "prompt",
    toolUseId: `tool-${sequence}`,
    attributes: { tool_name: name, success: true },
  };
}

function workerScript(dir, records, hang) {
  const worker = join(dir, hang ? "hang-worker.mjs" : "exit-worker.mjs");
  const lines = records.map((record) => `process.stdout.write(${JSON.stringify(`${JSON.stringify(record)}\n`)});`);
  writeFileSync(worker, `${lines.join("\n")}\n${hang ? "setInterval(() => {}, 1000);\n" : ""}`);
  return worker;
}

function hangWorker(dir, records) {
  return workerScript(dir, records, true);
}

test("the 8 hour window spills closed spans and keeps open spans", { timeout: 10000 }, async () => {
  const windowMs = 28_800_000;
  const now = 20_000_000_000;
  const oldMs = now - windowMs - 1;
  const youngMs = now - windowMs + 1;
  let clock = now;
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-window-"));
  const worker = hangWorker(stateDir, [
    toolRecord(oldMs, "old_tool", 1),
    toolRecord(youngMs, "young_tool", 2),
  ]);
  let live;
  let parser;
  let second;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: null,
      memWindowMs: windowMs,
      now: () => clock,
    });
    const page = await fetch(live.url);
    const html = await page.text();
    assert.match(html, /id="bounds"/);
    assert.match(html, /bounds\.textContent/);
    assert.match(html, /showBounds\(run\.bounds\)/);
    assert.equal(html.includes("bounds.innerHTML"), false);
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "window", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let bounds = null;
    while (!bounds) {
      const msg = await parser.next();
      if (msg.type === "bounds" && msg.runId === accepted.runId) bounds = msg;
    }
    assert.equal(bounds.boundaryMs, now - windowMs);
    assert.equal(bounds.spilled, 1);
    const again = await fetch(`${live.url}events`);
    second = sseParser(again);
    let snapshot = null;
    while (!snapshot) {
      const msg = await second.next();
      if (msg.type === "snapshot") snapshot = msg;
    }
    const resident = snapshot.runs[0].spans;
    const tools = resident.map((span) => span.attributes["gen_ai.tool.name"]).filter(Boolean);
    assert.equal(tools.includes("young_tool"), true);
    assert.equal(tools.includes("old_tool"), false);
    assert.equal(resident.some((span) => span.status === "running"), true);
    assert.equal(snapshot.runs[0].bounds.boundaryMs, now - windowMs);
    assert.equal(snapshot.runs[0].bounds.spilled, 1);
    const queried = await fetch(`${live.url}runs/${accepted.runId}/spans?from=${oldMs}&to=${oldMs}&limit=10&offset=0`);
    const body = await queried.json();
    assert.equal(queried.status, 200);
    assert.equal(body.total, 1);
    assert.equal(body.spans.length, 1);
    assert.equal(body.spans[0].attributes["gen_ai.tool.name"], "old_tool");
    const paged = await fetch(`${live.url}runs/${accepted.runId}/spans?limit=1&offset=0`);
    const firstPage = await paged.json();
    assert.equal(firstPage.limit, 1);
    assert.equal(firstPage.spans.length, 1);
    assert.equal(firstPage.total > 1, true);
    const bad = await fetch(`${live.url}runs/${accepted.runId}/spans?from=nope`);
    const badBody = await bad.json();
    assert.equal(bad.status, 400);
    assert.equal(badBody.error, "bad request");
    clock = youngMs + windowMs + 1;
    const moved = await fetch(`${live.url}runs/${accepted.runId}/spans?from=${youngMs}&to=${youngMs}`);
    const young = await moved.json();
    assert.equal(young.spans.some((span) => span.attributes["gen_ai.tool.name"] === "young_tool"), true);
    assert.equal(young.spans.some((span) => span.attributes["gen_ai.tool.name"] === "old_tool"), false);
    let nextBounds = null;
    while (!nextBounds) {
      const msg = await parser.next();
      if (msg.type === "bounds" && msg.spilled === 2) nextBounds = msg;
    }
    assert.equal(nextBounds.boundaryMs, clock - windowMs);
    const third = await fetch(`${live.url}events`);
    const thirdParser = sseParser(third);
    let after = null;
    while (!after) {
      const msg = await thirdParser.next();
      if (msg.type === "snapshot") after = msg;
    }
    await thirdParser.cancel();
    const names = after.runs[0].spans.map((span) => span.attributes["gen_ai.tool.name"]).filter(Boolean);
    assert.equal(names.includes("young_tool"), false);
    assert.equal(names.includes("old_tool"), false);
    assert.equal(after.runs[0].spans.some((span) => span.status === "running"), true);
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (second) await second.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a later record stays on the span that already left memory", { timeout: 10000 }, async () => {
  const windowMs = 28_800_000;
  const now = 20_000_000_000;
  const oldMs = now - windowMs - 1;
  const laterMs = oldMs + 10_000;
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-reattach-"));
  const worker = hangWorker(stateDir, [
    {
      eventName: "grok_code.assistant_response",
      sequence: 1,
      timeUnixNano: nano(oldMs),
      sessionId: "session",
      promptId: "prompt",
      toolUseId: null,
      attributes: { model: "grok-4.7" },
    },
    {
      eventName: "grok_code.tool_result",
      sequence: 2,
      timeUnixNano: nano(laterMs),
      sessionId: "session",
      promptId: "prompt",
      toolUseId: "tool-1",
      attributes: { tool_name: "run_terminal_command", success: true, model: "grok-4.7" },
    },
  ]);
  let live;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: null,
      memWindowMs: windowMs,
      now: () => now,
    });
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "reattach", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let body = null;
    for (let i = 0; i < 50; i += 1) {
      const response = await fetch(`${live.url}runs/${accepted.runId}/spans?limit=20`);
      body = await response.json();
      const tools = (body.spans || []).filter((span) => span.attributes?.["gen_ai.tool.name"] === "run_terminal_command");
      if (tools.length === 1) break;
      await delay(20);
    }
    const chats = body.spans.filter((span) => span.name.startsWith("chat "));
    const tools = body.spans.filter((span) => span.attributes?.["gen_ai.tool.name"] === "run_terminal_command");
    assert.equal(chats.length, 1);
    assert.equal(tools.length, 1);
    assert.equal(BigInt(chats[0].endTimeUnixNano) >= BigInt(tools[0].endTimeUnixNano), true);
    assert.equal(chats[0].endTimeUnixNano, nano(laterMs));
  } finally {
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("an evicted parent is republished once and stays one row", { timeout: 10000 }, async () => {
  const windowMs = 28_800_000;
  const now = 20_000_000_000;
  const oldMs = now - windowMs - 1000;
  const laterMs = oldMs + 500;
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-parent-"));
  const worker = hangWorker(stateDir, [
    {
      eventName: "grok_code.assistant_response",
      sequence: 1,
      timeUnixNano: nano(oldMs),
      sessionId: "session",
      promptId: "prompt",
      toolUseId: null,
      attributes: { model: "grok-4.7" },
    },
    {
      eventName: "grok_code.tool_result",
      sequence: 2,
      timeUnixNano: nano(laterMs),
      sessionId: "session",
      promptId: "prompt",
      toolUseId: "tool-1",
      attributes: { tool_name: "run_terminal_command", success: true, model: "grok-4.7" },
    },
  ]);
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: null,
      memWindowMs: windowMs,
      now: () => now,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "parent", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let chat = null;
    const started = Date.now();
    while (!chat && Date.now() - started < 3000) {
      const msg = await parser.next();
      if (msg.type === "span" && msg.runId === accepted.runId && msg.span.name.startsWith("chat ") && msg.span.durationMs === 500) {
        chat = msg.span;
      }
    }
    assert.equal(chat.durationMs, 500);
    const before = walkJsonl(stateDir).map((file) => readFileSync(file, "utf8").trim().split("\n").length);
    await fetch(`${live.url}runs/${accepted.runId}/spans?limit=20`);
    await fetch(`${live.url}runs/${accepted.runId}/spans?limit=20`);
    const after = walkJsonl(stateDir).map((file) => readFileSync(file, "utf8").trim().split("\n").length);
    assert.deepEqual(after, before);
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("finish does not put an evicted span back on the page", { timeout: 10000 }, async () => {
  const windowMs = 28_800_000;
  const now = 20_000_000_000;
  const oldMs = now - windowMs - 1;
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-finish-publish-"));
  const worker = workerScript(stateDir, [
    {
      eventName: "grok_code.assistant_response",
      sequence: 1,
      timeUnixNano: nano(oldMs),
      sessionId: "session",
      promptId: "prompt",
      toolUseId: null,
      attributes: { model: "grok-4.7" },
    },
  ], false);
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: null,
      memWindowMs: windowMs,
      now: () => now,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "finish", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let chats = 0;
    let terminal = null;
    while (!terminal) {
      const msg = await parser.next();
      if (msg.type === "span" && msg.runId === accepted.runId && msg.span.name.startsWith("chat ")) chats += 1;
      if (msg.type === "run" && msg.runId === accepted.runId && msg.status !== "running") terminal = msg;
    }
    assert.equal(terminal.status, "done");
    assert.equal(chats, 1);
    const again = await fetch(`${live.url}events`);
    const second = sseParser(again);
    let snapshot = null;
    while (!snapshot) {
      const msg = await second.next();
      if (msg.type === "snapshot") snapshot = msg;
    }
    await second.cancel();
    const names = snapshot.runs[0].spans.map((span) => span.name);
    assert.equal(names.some((name) => name.startsWith("chat ")), false);
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("finish publishes the final status before a slow export flush", { timeout: 15000 }, async () => {
  const windowMs = 28_800_000;
  const now = 20_000_000_000;
  const oldMs = now - windowMs - 1;
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-flush-"));
  const worker = workerScript(stateDir, [
    {
      eventName: "grok_code.session_start",
      sequence: 1,
      timeUnixNano: nano(oldMs),
      sessionId: "session",
      promptId: null,
      toolUseId: null,
      attributes: {},
    },
  ], false);
  const sink = await listen((req, res) => {
    req.on("data", () => {});
    req.on("error", () => {});
    res.on("error", () => {});
  });
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureWorker: worker,
      otlpEndpoint: `http://127.0.0.1:${sink.address().port}/v1/traces`,
      memWindowMs: windowMs,
      boundsIntervalMs: 10,
      now: () => now,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "flush", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202);
    let chief = null;
    let terminal = null;
    while (!terminal) {
      const msg = await parser.next();
      if (msg.type === "span" && msg.runId === accepted.runId && msg.span.name === "invoke_agent chief-of-staff") chief = msg.span;
      if (msg.type === "run" && msg.runId === accepted.runId && msg.status !== "running") terminal = msg;
    }
    assert.equal(terminal.status, "done");
    assert.equal(chief.status, "ok");
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
    await close(sink);
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a killed run keeps spans that already ended", { timeout: 10000 }, async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-kill-"));
  const worker = hangWorker(stateDir, [toolRecord(Date.now(), "run_terminal_command", 1)]);
  const boot = join(stateDir, "boot.mjs");
  const server = pathToFileURL(join(packageDir, "demo", "live-server.mjs")).href;
  writeFileSync(boot, `import { startLive } from ${JSON.stringify(server)};
const live = await startLive({
  port: 0,
  stateDir: ${JSON.stringify(stateDir)},
  backend: "fixture",
  fixtureWorker: ${JSON.stringify(worker)},
  otlpEndpoint: null,
  env: process.env,
});
process.stdout.write("listening 127.0.0.1:" + live.port + "\\n");
setInterval(() => {}, 1000);
`);
  const env = { ...process.env };
  delete env.TRACEFLEET_DEGRADE;
  delete env.TRACEFLEET_OTLP_ENDPOINT;
  delete env.TRACEFLEET_FIXTURE_GAP_MS;
  delete env.TRACEFLEET_LIVE_MEM_WINDOW_MS;
  const child = spawn(process.execPath, [boot], { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString("utf8");
  });
  let workerPid = null;
  try {
    let port = null;
    for (let i = 0; i < 50 && port == null; i += 1) {
      const match = /listening 127\.0\.0\.1:(\d+)/.exec(output);
      if (match) port = Number(match[1]);
      else await delay(20);
    }
    assert.ok(port, output);
    const posted = await fetch(`http://127.0.0.1:${port}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "kill", backend: "fixture" }),
    });
    assert.equal(posted.status, 202, await posted.text());
    let text = "";
    for (let i = 0; i < 50 && !text.includes("\"code\":\"ok\""); i += 1) {
      const files = walkJsonl(stateDir);
      text = files.map((file) => readFileSync(file, "utf8")).join("\n");
      if (!text.includes("\"code\":\"ok\"")) await delay(20);
    }
    assert.match(text, /"code":"ok"/);
    const health = await fetch(`http://127.0.0.1:${port}/health`).then((response) => response.json());
    workerPid = health.workers[0] ?? null;
    child.kill("SIGKILL");
    const code = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(code, null);
    assert.equal(child.signalCode, "SIGKILL");
    const files = walkJsonl(stateDir);
    assert.equal(files.length, 1);
    const saved = readFileSync(files[0], "utf8");
    assert.match(saved, /"code":"ok"/);
    assert.equal(saved.includes("cancelled"), false);
    const rows = saved.trim().split("\n").map((line) => JSON.parse(line));
    const tool = rows.find((row) => row.attributes["gen_ai.tool.name"] === "run_terminal_command");
    assert.equal(tool.status.code, "ok");
  } finally {
    if (child.exitCode == null && !child.signalCode) child.kill("SIGKILL");
    if (workerPid) {
      try {
        process.kill(workerPid, "SIGKILL");
      } catch {
        workerPid = null;
      }
    }
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("a fixture run rebases span times into the run window", { timeout: 15000 }, async () => {
  const records = loadFixture(defaultFixtureDir());
  let earliest = null;
  let latest = null;
  for (const record of records) {
    const time = BigInt(record.timeUnixNano);
    if (earliest == null || time < earliest) earliest = time;
    if (latest == null || time > latest) latest = time;
  }
  const duration = latest - earliest;
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-live-rebase-"));
  let live;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      fixtureGapMs: 0,
      otlpEndpoint: null,
    });
    const started = BigInt(Date.now()) * 1000000n;
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "rebase", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202, JSON.stringify(accepted));
    let body = null;
    for (let i = 0; i < 80; i += 1) {
      const response = await fetch(`${live.url}runs/${accepted.runId}/spans?limit=20`);
      body = await response.json();
      const spans = body.spans ?? [];
      if (spans.length === chain.length && spans.every((span) => span.status === "ok")) break;
      await delay(50);
    }
    const finished = BigInt(Date.now()) * 1000000n;
    assert.equal(body.spans.length, chain.length);
    const byName = new Map(body.spans.map((span) => [span.name, span]));
    let parent = null;
    for (const name of chain) {
      const span = byName.get(name);
      assert.ok(span, name);
      assert.equal(span.parentSpanId, parent ? parent.spanId : null);
      const start = BigInt(span.startTimeUnixNano);
      const end = BigInt(span.endTimeUnixNano);
      assert.equal(start >= started, true, name);
      assert.equal(end <= finished + duration, true, name);
      assert.equal(end - start <= duration, true, name);
      assert.equal(start === earliest, false, name);
      parent = span;
    }
    const root = byName.get(chain[0]);
    assert.equal(BigInt(root.endTimeUnixNano) - BigInt(root.startTimeUnixNano), duration);
  } finally {
    if (live) await live.shutdown();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

function gitIn(dir, args) {
  const email = ["stamp", "example.invalid"].join("@");
  return execFileSync("git", [
    "-c", "commit.gpgsign=false",
    "-c", "user.name=Tracefleet Stamp",
    "-c", `${["user", "email"].join(".")}=${email}`,
    ...args,
  ], {
    cwd: dir,
    env: {
      ...process.env,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Tracefleet Stamp",
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: "Tracefleet Stamp",
      GIT_COMMITTER_EMAIL: email,
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function jsonlRows(text) {
  const byId = new Map();
  for (const line of text.trim().split("\n").filter(Boolean)) {
    const row = JSON.parse(line);
    byId.set(row.spanId, row);
  }
  return [...byId.values()];
}

async function finishFixture(stateDir) {
  let live;
  let parser;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      backend: "fixture",
      otlpEndpoint: null,
    });
    const events = await fetch(`${live.url}events`);
    parser = sseParser(events);
    let hello;
    while (!hello) {
      const msg = await parser.next();
      if (msg.type === "hello") hello = msg;
    }
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "stamp", backend: "fixture" }),
    });
    const accepted = await posted.json();
    assert.equal(posted.status, 202, JSON.stringify(accepted));
    let terminal = null;
    let chief = null;
    while (!terminal) {
      const msg = await parser.next();
      if (msg.type === "span" && msg.runId === accepted.runId && msg.span.name === "invoke_agent chief-of-staff") {
        chief = msg.span;
      }
      if (msg.type === "run" && msg.runId === accepted.runId && msg.status !== "running") terminal = msg;
    }
    assert.equal(terminal.status, "done");
    const files = walkJsonl(stateDir);
    assert.equal(files.length, 1);
    return { text: readFileSync(files[0], "utf8"), chief };
  } finally {
    if (parser) await parser.cancel().catch(() => {});
    if (live) await live.shutdown();
  }
}

test("live fixture stamps the run directory git HEAD and invents none outside a repo", { timeout: 20000 }, async () => {
  const skill = readFileSync(fileURLToPath(new URL("../../../.agents/skills/poteto-mode/SKILL.md", import.meta.url)), "utf8");
  const marker = skill.split("\n").find((line) => line.length > 60);
  assert.ok(marker);
  const plain = mkdtempSync(join(tmpdir(), "tracefleet-live-stamp-plain-"));
  const repo = mkdtempSync(join(tmpdir(), "tracefleet-live-stamp-git-"));
  try {
    const plainRun = await finishFixture(plain);
    assert.equal(plainRun.text.includes("vcs.ref.head.revision"), false);
    assert.equal(plainRun.text.includes("artifact.hash"), false);
    assert.equal(plainRun.chief.attributes["vcs.ref.head.revision"], undefined);
    assert.equal(plainRun.text.includes(marker), false);
    assert.equal(plainRun.text.includes(skill), false);

    gitIn(repo, ["init", "-b", "main"]);
    gitIn(repo, ["commit", "--allow-empty", "-m", "stamp"]);
    const head = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const checkout = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const gitRun = await finishFixture(repo);
    const rows = jsonlRows(gitRun.text);
    const chief = rows.find((row) => row.name === "invoke_agent chief-of-staff");
    const sub = rows.find((row) => row.name === "subagent worker");
    const link = sub.links.find((item) => item.attributes["tracefleet.prov.relation"] === "used");
    assert.equal(chief.attributes["vcs.ref.head.revision"], head);
    assert.equal(chief.resource["vcs.ref.head.revision"], head);
    assert.equal(link.attributes["vcs.ref.head.revision"], head);
    assert.notEqual(head, checkout);
    assert.equal(gitRun.chief.attributes["vcs.ref.head.revision"], head);
    assert.equal(gitRun.text.includes("artifact.hash"), false);
    assert.equal(gitRun.text.includes(marker), false);
    assert.equal(gitRun.text.includes(skill), false);
    for (const row of rows) {
      if (row === chief) continue;
      assert.equal(row.attributes["vcs.ref.head.revision"], undefined);
    }
  } finally {
    rmSync(plain, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});
