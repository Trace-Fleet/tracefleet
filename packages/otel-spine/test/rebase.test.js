import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFixture, rebaseRecordTimes, replayRecords } from "../src/replay.js";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.100");

function bounds(records) {
  let earliest = null;
  let latest = null;
  for (const record of records) {
    if (record.timeUnixNano == null || record.timeUnixNano === "") continue;
    const time = BigInt(record.timeUnixNano);
    if (earliest == null || time < earliest) earliest = time;
    if (latest == null || time > latest) latest = time;
  }
  return { earliest, latest, duration: latest - earliest };
}

test("replay keeps fixture offsets and lands spans on the run clock", () => {
  const records = loadFixture(fixtureDir);
  const { earliest, duration } = bounds(records);
  const origin = BigInt(Date.parse("2026-12-09T21:00:00.000Z")) * 1000000n;
  const replay = replayRecords(records, { originUnixNano: origin.toString() });
  assert.equal(replay.spans.length, 5);
  for (const span of replay.spans) {
    const start = BigInt(span.startTimeUnixNano);
    const end = BigInt(span.endTimeUnixNano);
    assert.equal(start >= origin, true, span.name);
    assert.equal(end <= origin + duration, true, span.name);
    assert.equal(end >= start, true, span.name);
    assert.equal(start === earliest, false, span.name);
  }
  assert.equal(BigInt(replay.root.endTimeUnixNano) - BigInt(replay.root.startTimeUnixNano), duration);
  const tool = replay.worker.toolSpans[0];
  const llm = replay.worker.llmSpans[0];
  assert.equal(tool.parentSpanId, llm.spanId);
  assert.equal(llm.parentSpanId, replay.worker.agent.spanId);
  assert.equal(replay.worker.agent.parentSpanId, replay.delegation.spanId);
  assert.equal(replay.delegation.parentSpanId, replay.root.spanId);
  assert.equal(replay.root.parentSpanId, null);
  const shifted = rebaseRecordTimes(records, origin.toString());
  assert.equal(BigInt(shifted[0].timeUnixNano) - origin, BigInt(records[0].timeUnixNano) - earliest);
});

test("replay without an origin uses the current run time", () => {
  const before = BigInt(Date.now()) * 1000000n;
  const replay = replayRecords(loadFixture(fixtureDir));
  const after = BigInt(Date.now()) * 1000000n;
  const start = BigInt(replay.root.startTimeUnixNano);
  assert.equal(start >= before, true);
  assert.equal(start <= after, true);
});
