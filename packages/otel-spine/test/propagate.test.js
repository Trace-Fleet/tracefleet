import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFixture, replayRecords, runWorker } from "../src/replay.js";
import { formatTraceparent, spanStartFromTracestate, spawnWithTrace, traceEnv } from "../src/traceparent.js";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.106");
const records = loadFixture(fixtureDir);

function workerScript() {
  const replayUrl = new URL("../src/replay.js", import.meta.url);
  return `
import { loadFixture, runWorker } from ${JSON.stringify(replayUrl.href)};
const records = loadFixture(${JSON.stringify(fixtureDir)});
const result = runWorker(records, { parentEnv: process.env });
process.stdout.write(JSON.stringify({
  traceId: result.agent.traceId,
  parentSpanId: result.agent.parentSpanId,
  name: result.agent.name,
  delegatedBy: result.agent.attributes["tracefleet.delegated_by"] ?? null,
  spanIds: result.spans.map((span) => span.spanId),
}));
`;
}

function collect(child) {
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
  return new Promise((resolve) => {
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

test("worker spawned with TRACEPARENT continues the delegation span", async () => {
  const replay = replayRecords(records);
  assert.equal(replay.worker.agent.traceId, replay.root.traceId);
  assert.equal(replay.worker.agent.parentSpanId, replay.delegation.spanId);
  assert.equal(replay.env.TRACEPARENT, formatTraceparent(replay.delegation));
  assert.equal(replay.env.TRACESTATE, "tracefleet=delegator:chief-of-staff");
  assert.equal(replay.worker.agent.attributes["tracefleet.delegated_by"], "chief-of-staff");

  const child = spawnWithTrace(replay.delegation, process.execPath, ["--input-type=module", "-e", workerScript()], {
    env: { PATH: process.env.PATH ?? "" },
  });
  const result = await collect(child);
  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.name, "invoke_agent worker");
  assert.equal(printed.traceId, replay.delegation.traceId);
  assert.equal(printed.parentSpanId, replay.delegation.spanId);
  assert.equal(printed.delegatedBy, "chief-of-staff");
  const chiefIds = new Set(replay.spans.map((span) => span.spanId));
  const firstIds = new Set(printed.spanIds);
  assert.equal(firstIds.size, printed.spanIds.length);
  for (const id of firstIds) assert.equal(chiefIds.has(id), false);

  const again = await collect(spawnWithTrace(replay.delegation, process.execPath, ["--input-type=module", "-e", workerScript()], {
    env: { PATH: process.env.PATH ?? "", TRACESTATE: "tracefleet=delegator:someone-else" },
  }));
  assert.equal(again.code, 0, again.stderr);
  const second = JSON.parse(again.stdout);
  const secondIds = new Set(second.spanIds);
  assert.equal(secondIds.size, second.spanIds.length);
  for (const id of secondIds) {
    assert.equal(chiefIds.has(id), false);
    assert.equal(firstIds.has(id), false);
  }
  assert.equal(second.parentSpanId, replay.delegation.spanId);
  assert.equal(second.delegatedBy, "chief-of-staff");
});

test("a worker's child gets a span-id block nested under its parent", async () => {
  const span = {
    traceId: "ab".repeat(16),
    spanId: "cd".repeat(8),
    flags: "01",
    traceState: "tracefleet=delegator:chief-of-staff;worker:1",
  };
  async function readState() {
    const child = spawnWithTrace(span, process.execPath, ["-e", "process.stdout.write(process.env.TRACESTATE ?? '')"], {
      env: { PATH: process.env.PATH ?? "", TRACESTATE: "tracefleet=delegator:someone-else;worker:9" },
    });
    const result = await collect(child);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  }
  const first = await readState();
  const second = await readState();
  assert.match(first, /^tracefleet=delegator:chief-of-staff;worker:1\.\d+$/);
  assert.match(second, /^tracefleet=delegator:chief-of-staff;worker:1\.\d+$/);
  assert.notEqual(first, second);
  const parentStart = spanStartFromTracestate(span.traceState);
  const firstStart = spanStartFromTracestate(first);
  const secondStart = spanStartFromTracestate(second);
  assert.notEqual(firstStart, parentStart);
  assert.notEqual(secondStart, parentStart);
  assert.notEqual(firstStart, secondStart);
});

test("traceEnv drops tracestate that belongs to a different trace", () => {
  const span = {
    traceId: "ab".repeat(16),
    spanId: "cd".repeat(8),
    flags: "01",
  };
  const cleared = traceEnv(span, {
    TRACEPARENT: "00-" + "11".repeat(16) + "-" + "22".repeat(8) + "-01",
    TRACESTATE: "tracefleet=delegator:someone-else",
  });
  assert.equal(cleared.TRACEPARENT, formatTraceparent(span));
  assert.equal(Object.hasOwn(cleared, "TRACESTATE"), false);
  const replaced = traceEnv({ ...span, traceState: "tracefleet=delegator:chief-of-staff" }, {
    TRACESTATE: "other=keep-me",
  });
  assert.equal(replaced.TRACESTATE, "tracefleet=delegator:chief-of-staff");
});

test("malformed or absent traceparent starts a fresh root", () => {
  const headers = [
    undefined,
    "",
    "nope",
    "00-zzzz",
    `00-${"0".repeat(32)}-${"1".repeat(16)}-01`,
    `00-${"a".repeat(32)}-${"0".repeat(16)}-01`,
    `ff-${"ab".repeat(16)}-${"cd".repeat(8)}-01`,
  ];
  for (const header of headers) {
    const env = header === undefined ? {} : { TRACEPARENT: header, TRACESTATE: "tracefleet=delegator:chief-of-staff" };
    const worker = runWorker(records, { parentEnv: env });
    assert.equal(worker.agent.parentSpanId, null);
    assert.equal(worker.agent.name, "invoke_agent worker");
    assert.equal(worker.agent.attributes["tracefleet.delegated_by"], undefined);
    assert.match(worker.agent.traceId, /^[0-9a-f]{32}$/);
    assert.notEqual(worker.agent.traceId, "0".repeat(32));
  }
  const empty = runWorker([], { parentEnv: { TRACEPARENT: "nope" } });
  assert.equal(empty.agent.parentSpanId, null);
  assert.equal(empty.agent.name, "invoke_agent worker");
});
