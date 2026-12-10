import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { EVENT_TARGET } from "../src/attach.js";
import { loadFixture, replayRecords } from "../src/replay.js";

const chain = [
  "invoke_agent chief-of-staff",
  "subagent worker",
  "invoke_agent worker",
  "chat grok-4.7",
  "execute_tool run_terminal_command",
];
const examplePath = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-code-schema-example.json");
const capturedDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.106");
const envelopeTraceId = "00000000000000000000000000000001";
const chatSpanId = "aaaaaaaaaaaaaaaa";
const toolSpanId = "bbbbbbbbbbbbbbbb";

function loadExample() {
  const parsed = JSON.parse(readFileSync(examplePath, "utf8"));
  assert.match(parsed.label, /Not a capture/);
  return parsed.records;
}

function parentNames(spans) {
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  if (byId.size !== spans.length) throw new Error("duplicate span id");
  const roots = spans.filter((span) => !span.parentSpanId || !byId.has(span.parentSpanId));
  if (roots.length !== 1) throw new Error(`roots ${roots.length}`);
  const names = [];
  const seen = new Set();
  let span = roots[0];
  while (span) {
    if (seen.has(span.spanId)) throw new Error("cycle");
    seen.add(span.spanId);
    names.push(span.name);
    const children = spans.filter((child) => child.parentSpanId === span.spanId);
    if (children.length > 1) throw new Error("branch");
    span = children[0];
  }
  if (seen.size !== spans.length) throw new Error("orphan");
  return names;
}

function withIds(records, traceId, spanFor) {
  return records.map((record) => ({
    ...record,
    traceId,
    spanId: spanFor(record),
  }));
}

test("captured grok 1.0.106 logs have no trace context and replay as one chain", () => {
  const records = loadFixture(capturedDir);
  assert.equal(records.length, 10);
  for (const record of records) {
    assert.equal(record.traceId, "");
    assert.equal(record.spanId, "");
    assert.equal(record.scopeName, "ai.xai.grok_code");
    assert.equal(Object.hasOwn(record, "parentSpanId"), false);
  }
  const replay = replayRecords(records);
  assert.equal(replay.spans.length, chain.length);
  assert.equal(replay.worker.llmSpans.length, 1);
  assert.equal(replay.worker.toolSpans.length, 1);
  assert.deepEqual(parentNames(replay.spans), chain);
  assert.equal(new Set(replay.spans.map((span) => span.traceId)).size, 1);
});

test("schema example logs replay to the same parent chain without extra spans", () => {
  const records = loadExample();
  assert.ok(records.length > chain.length);
  for (const record of records) {
    assert.equal(record.traceId, "");
    assert.equal(record.spanId, "");
    assert.equal(record.resource["service.name"], "grok-cli");
    assert.equal(record.resource["grok_code.schema.version"], "v1");
  }
  const replay = replayRecords(records);
  assert.equal(replay.spans.length, chain.length);
  assert.equal(replay.worker.llmSpans.length, 1);
  assert.equal(replay.worker.toolSpans.length, 1);
  assert.equal(replay.spans.filter((span) => span.name === "subagent worker").length, 1);
  assert.equal(replay.spans.some((span) => span.name.startsWith("skill ")), false);
  assert.deepEqual(parentNames(replay.spans), chain);
  assert.ok(replay.worker.agent.events.some((event) => event.name === "grok_code.subagent"));
  assert.ok(replay.worker.agent.events.some((event) => event.name === "grok_code.skill_activated"));
  assert.ok(replay.worker.llmSpans[0].events.some((event) => event.name === "grok_code.api_error"));
  const repeated = replayRecords(records.concat([records.find((record) => record.eventName === "grok_code.tool_result")]));
  assert.equal(repeated.worker.toolSpans.length, 1);
  assert.equal(repeated.spans.length, chain.length);
});

test("a log span id on the delegation trace is kept and a foreign trace id is not a second tree", () => {
  const records = loadExample();
  const adopted = withIds(records, "", (record) => {
    if (record.toolUseId) return toolSpanId;
    if (record.promptId === "prompt-main" && record.eventName !== "grok_code.session_end") return chatSpanId;
    return "";
  });
  const onEnvelope = replayRecords(adopted);
  assert.equal(onEnvelope.root.traceId, envelopeTraceId);
  assert.equal(onEnvelope.worker.llmSpans.length, 1);
  assert.equal(onEnvelope.worker.toolSpans.length, 1);
  assert.equal(onEnvelope.worker.llmSpans[0].spanId, chatSpanId);
  assert.equal(onEnvelope.worker.toolSpans[0].spanId, toolSpanId);
  assert.equal(onEnvelope.worker.toolSpans[0].parentSpanId, chatSpanId);
  assert.deepEqual(parentNames(onEnvelope.spans), chain);
  assert.equal(new Set(onEnvelope.spans.map((span) => span.spanId)).size, chain.length);

  const matched = withIds(records, envelopeTraceId, (record) => {
    if (record.toolUseId) return toolSpanId;
    if (record.promptId === "prompt-main") return chatSpanId;
    return "";
  });
  const sameTrace = replayRecords(matched);
  assert.equal(sameTrace.root.traceId, envelopeTraceId);
  assert.equal(sameTrace.worker.llmSpans[0].spanId, chatSpanId);
  assert.equal(sameTrace.worker.toolSpans[0].spanId, toolSpanId);
  assert.equal(sameTrace.spans.length, chain.length);

  const foreignTrace = "fedcba9876543210fedcba9876543210";
  const foreignSpan = "0123456789abcdef";
  const foreign = withIds(records, foreignTrace, () => foreignSpan);
  const kept = replayRecords(foreign);
  assert.equal(kept.spans.length, chain.length);
  assert.equal(kept.worker.llmSpans.length, 1);
  assert.equal(kept.worker.toolSpans.length, 1);
  assert.equal(new Set(kept.spans.map((span) => span.traceId)).size, 1);
  assert.notEqual(kept.root.traceId, foreignTrace);
  assert.equal(kept.spans.some((span) => span.spanId === foreignSpan), false);
  assert.deepEqual(parentNames(kept.spans), chain);
});

test("conflicting log span ids still produce one tool span", () => {
  const records = loadExample().map((record, index) => {
    if (!record.toolUseId) return record;
    return { ...record, spanId: index === 3 ? "cccccccccccccccc" : "dddddddddddddddd" };
  });
  const replay = replayRecords(records);
  assert.equal(replay.worker.toolSpans.length, 1);
  assert.equal(replay.spans.length, chain.length);
  assert.notEqual(replay.worker.toolSpans[0].spanId, "cccccccccccccccc");
  assert.notEqual(replay.worker.toolSpans[0].spanId, "dddddddddddddddd");
});

test("dropping subagent and skill from the event map opens extra chat spans and breaks the chain", () => {
  const records = loadExample();
  const broken = { ...EVENT_TARGET };
  delete broken["grok_code.subagent"];
  delete broken["grok_code.skill_activated"];
  const replay = replayRecords(records, { eventTarget: broken });
  assert.equal(replay.worker.llmSpans.length, 3);
  assert.equal(replay.worker.toolSpans.length, 1);
  assert.throws(() => parentNames(replay.spans), /branch/);
  assert.equal(replayRecords(records).worker.llmSpans.length, 1);
});

test("a broken parent link fails the replay chain check", () => {
  const spans = replayRecords(loadExample()).spans.map((span) => ({ ...span }));
  const tool = spans.find((span) => span.kind === "tool");
  const root = spans.find((span) => span.name === "invoke_agent chief-of-staff");
  tool.parentSpanId = root.spanId;
  assert.throws(() => parentNames(spans), /branch/);
  assert.deepEqual(parentNames(replayRecords(loadFixture(capturedDir)).spans), chain);
});
