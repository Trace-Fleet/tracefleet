import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./check.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const traceId = "ab".repeat(16);
const names = [
  "invoke_agent chief-of-staff",
  "subagent worker",
  "invoke_agent worker",
  "chat grok-4.7",
  "execute_tool run_terminal_command",
];

function hexId(n) {
  return n.toString(16).padStart(16, "0");
}

function span(index, { links = [], attributes = undefined } = {}) {
  const row = {
    traceId,
    spanId: hexId(index + 1),
    name: names[index],
    startTimeUnixNano: String(index + 1),
    links,
  };
  if (index > 0) row.parentSpanId = hexId(index);
  if (attributes) row.attributes = attributes;
  return row;
}

function usedLink(targetIndex) {
  return {
    traceId,
    spanId: hexId(targetIndex + 1),
    attributes: [{ key: "tracefleet.prov.relation", value: { stringValue: "used" } }],
  };
}

function batches(spans) {
  return { batches: [{ scopeSpans: [{ spans }] }] };
}

function writeTrace(doc) {
  const dir = mkdtempSync(join(tmpdir(), "verify-live-demo-"));
  const file = join(dir, "trace.json");
  writeFileSync(file, JSON.stringify(doc));
  return { dir, file };
}

function runChecker(args, evid) {
  return spawnSync(process.execPath, [checker, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      TRACEFLEET_VERIFY_EVID: evid,
      TRACEFLEET_OTLP_ENDPOINT: "",
    },
  });
}

test("a trace with the wrong span count fails", () => {
  const spans = [0, 1, 2, 3].map((index) => span(index, {
    links: index === 1 ? [usedLink(3)] : [],
  }));
  const { dir, file } = writeTrace(batches(spans));
  const result = runChecker(["--trace", file], dir);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.notEqual(result.status, 0, output);
  assert.match(output, /result=FAIL/);
  assert.match(output, /span count 4, expected 5/);
  assert.equal(readFileSync(join(dir, "evidence.txt"), "utf8").includes("result=FAIL"), true);
});

test("a five-span tree without a used link fails", () => {
  const spans = names.map((_, index) => span(index, {
    links: index === 1 ? [{
      traceId,
      spanId: hexId(5),
      attributes: [{ key: "tracefleet.prov.relation", value: { stringValue: "generated" } }],
    }] : [],
    attributes: index === 1 ? [{ key: "tracefleet.prov.relation", value: { stringValue: "used" } }] : undefined,
  }));
  const { dir, file } = writeTrace(batches(spans));
  const result = runChecker(["--trace", file], dir);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.notEqual(result.status, 0, output);
  assert.match(output, /result=FAIL/);
  assert.match(output, /spans=5/);
  assert.match(output, /missing tracefleet\.prov\.relation=used link/);
  assert.equal(/span count /.test(output), false);
});

test("a Tempo v2 trace with base64 ids and a used link passes", () => {
  const spans = names.map((_, index) => {
    const row = span(index, { links: index === 1 ? [usedLink(4)] : [] });
    row.traceId = Buffer.from(traceId, "hex").toString("base64");
    row.spanId = Buffer.from(row.spanId, "hex").toString("base64");
    if (row.parentSpanId) row.parentSpanId = Buffer.from(row.parentSpanId, "hex").toString("base64");
    for (const link of row.links) {
      link.traceId = Buffer.from(link.traceId, "hex").toString("base64");
      link.spanId = Buffer.from(link.spanId, "hex").toString("base64");
    }
    return row;
  });
  const doc = { trace: { resourceSpans: [{ scopeSpans: [{ spans }] }] } };
  const { dir, file } = writeTrace(doc);
  const result = runChecker(["--trace", file], dir);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(result.stdout, /result=PASS/);
  assert.match(result.stdout, new RegExp(`trace=${traceId}`));
  assert.match(result.stdout, /spans=5/);
  assert.match(result.stdout, /used=[1-9]/);
  assert.match(result.stdout, /grafana=http:\/\/127\.0\.0\.1:3001\/d\/tracefleet-replay\?var-traceId=abababababababababababababababab/);
  for (const name of names) assert.match(result.stdout, new RegExp(name.replace(/[.]/g, "\\.")));
});

test("the recorded fixture replay passes", () => {
  const replay = spawnSync(process.execPath, ["packages/otel-spine/src/replay.js"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, TRACEFLEET_OTLP_ENDPOINT: "" },
  });
  assert.equal(replay.status, 0, replay.stderr);
  const jsonl = replay.stdout.trim().split("\n").find((line) => line.startsWith("jsonl="));
  assert.ok(jsonl, replay.stdout);
  const dir = mkdtempSync(join(tmpdir(), "verify-live-demo-fixture-"));
  const result = runChecker(["--trace", jsonl.slice("jsonl=".length)], dir);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(result.stdout, /result=PASS/);
  assert.match(result.stdout, /spans=5/);
  assert.match(result.stdout, /used=[1-9]/);
  assert.match(result.stdout, /invoke_agent chief-of-staff/);
  assert.match(result.stdout, /subagent worker/);
  assert.match(result.stdout, /invoke_agent worker/);
  assert.match(result.stdout, /chat grok-4\.7/);
  assert.match(result.stdout, /execute_tool run_terminal_command/);
  assert.match(result.stdout, /grafana=http:\/\/127\.0\.0\.1:3001\/d\/tracefleet-replay\?var-traceId=[0-9a-f]{32}/);
  const saved = readFileSync(join(dir, "evidence.txt"), "utf8");
  assert.match(saved, /result=PASS/);
});

const RUN_BODY = '{"prompt":"reply with exactly: done","backend":"fixture"}';

function listen(port, onRequest) {
  const server = createServer(onRequest);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function closeServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

test("a tempo timeout still prints the trace id from the live post", async () => {
  const posted = "cd".repeat(16);
  let seen = "";
  let live;
  let tempo;
  try {
    live = await listen(0, async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      seen = Buffer.concat(chunks).toString("utf8");
      if (req.method !== "POST" || req.url !== "/runs" || seen !== RUN_BODY) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "bad request" }));
        return;
      }
      res.writeHead(202, { "content-type": "application/json" });
      res.end(JSON.stringify({ runId: "11".repeat(8), traceId: posted, backend: "fixture" }));
    });
    tempo = await listen(0, (req, res) => {
      res.writeHead(req.url === `/api/traces/${posted}` ? 404 : 500);
      res.end();
    });
    const livePort = live.address().port;
    const tempoPort = tempo.address().port;
    assert.notEqual(livePort, 8790);
    assert.notEqual(tempoPort, 3200);
    const dir = mkdtempSync(join(tmpdir(), "verify-live-demo-timeout-"));
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, [checker], {
        cwd: repo,
        env: {
          ...process.env,
          TRACEFLEET_VERIFY_EVID: dir,
          TRACEFLEET_VERIFY_POLL_MS: "400",
          TRACEFLEET_OTLP_ENDPOINT: "",
          TRACEFLEET_LIVE_RUNS_URL: `http://127.0.0.1:${livePort}/runs`,
          TRACEFLEET_TEMPO_URL: `http://127.0.0.1:${tempoPort}`,
        },
      });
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
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(seen, RUN_BODY, output);
    assert.notEqual(result.status, 0, output);
    assert.match(output, new RegExp(`^trace=${posted}$`, "m"));
    assert.match(output, new RegExp(`grafana=http://127\\.0\\.0\\.1:3001/d/tracefleet-replay\\?var-traceId=${posted}`));
    assert.match(output, /result=FAIL/);
    assert.match(output, /tempo poll timed out before 5 spans/);
    assert.equal(output.includes("trace=-"), false);
  } finally {
    await closeServer(live);
    await closeServer(tempo);
  }
});
