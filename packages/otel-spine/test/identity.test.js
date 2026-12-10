import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeExportLogs } from "../src/decode-logs.js";
import { createExporter } from "../src/export.js";
import { replayRecords } from "../src/replay.js";

const userValue = "user-fixture";
const emailValue = ["someone", "example.invalid"].join("@");
const teamValue = "team-fixture";
const hidden = {
  user: ["user", "id"].join("."),
  email: ["user", "email"].join("."),
  team: ["team", "id"].join("."),
};

function varint(value) {
  let rest = BigInt(value);
  const bytes = [];
  do {
    let byte = Number(rest & 127n);
    rest >>= 7n;
    if (rest > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (rest > 0n);
  return Buffer.from(bytes);
}

function tag(field, wire) {
  return varint(BigInt(field * 8 + wire));
}

function delimited(field, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  return Buffer.concat([tag(field, 2), varint(BigInt(body.length)), body]);
}

function fixed64(value) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(value));
  return Buffer.concat([tag(1, 1), buf]);
}

function anyValue(value) {
  if (typeof value === "number") return Buffer.concat([tag(3, 0), varint(BigInt(value))]);
  return delimited(1, Buffer.from(String(value), "utf8"));
}

function keyValue(key, value) {
  return Buffer.concat([
    delimited(1, Buffer.from(key, "utf8")),
    delimited(2, anyValue(value)),
  ]);
}

function logRecord(eventName, time, attributes) {
  return Buffer.concat([
    fixed64(time),
    ...attributes.map(([key, value]) => delimited(6, keyValue(key, value))),
    delimited(12, Buffer.from(eventName, "utf8")),
  ]);
}

function exportLogs(resourceAttributes, records) {
  const resource = Buffer.concat(resourceAttributes.map(([key, value]) => delimited(1, keyValue(key, value))));
  const scope = delimited(1, Buffer.from("ai.xai.grok_code", "utf8"));
  const scopeLogs = Buffer.concat([
    delimited(1, scope),
    ...records.map((record) => delimited(2, record)),
  ]);
  const resourceLogs = Buffer.concat([
    delimited(1, resource),
    delimited(2, scopeLogs),
  ]);
  return delimited(1, resourceLogs);
}

function withIdentity(attributes) {
  return [
    ...attributes,
    [hidden.user, userValue],
    [hidden.email, emailValue],
    [hidden.team, teamValue],
  ];
}

test("identity attributes on a grok log payload stay off replayed spans and resources", async () => {
  const payload = exportLogs(
    withIdentity([["service.name", "grok-cli"]]),
    [
      logRecord("grok_code.session_start", 10, withIdentity([
        ["event.sequence", 0],
        ["session.id", "session-fixture"],
        ["model", "grok-4.7"],
      ])),
      logRecord("grok_code.user_prompt", 20, withIdentity([
        ["event.sequence", 1],
        ["session.id", "session-fixture"],
        ["prompt.id", "prompt-fixture"],
        ["model", "grok-4.7"],
        ["prompt_length", 4],
      ])),
      logRecord("grok_code.tool_result", 30, withIdentity([
        ["event.sequence", 2],
        ["session.id", "session-fixture"],
        ["prompt.id", "prompt-fixture"],
        ["tool_use_id", "tool-fixture"],
        ["tool_name", "read_file"],
      ])),
    ],
  );
  const records = decodeExportLogs(payload);
  assert.equal(records.length, 3);
  for (const record of records) {
    assert.equal(record.attributes[hidden.user], userValue);
    assert.equal(record.attributes[hidden.email], emailValue);
    assert.equal(record.attributes[hidden.team], teamValue);
    assert.equal(record.resource[hidden.user], userValue);
    assert.equal(record.resource[hidden.email], emailValue);
    assert.equal(record.resource[hidden.team], teamValue);
  }

  const jsonlPath = join(mkdtempSync(join(tmpdir(), "tracefleet-identity-")), "spans.jsonl");
  const exporter = createExporter({ jsonlPath });
  const replay = replayRecords(records, { exporter });
  await exporter.flush();

  assert.equal(replay.spans.length, 5);
  assert.equal(replay.worker.llmSpans.length, 1);
  assert.equal(replay.worker.toolSpans.length, 1);
  assert.equal(replay.worker.agent.events[0].name, "grok_code.session_start");
  assert.equal(replay.worker.llmSpans[0].attributes["tracefleet.session.id"], "session-fixture");
  assert.equal(replay.worker.toolSpans[0].attributes["gen_ai.tool.name"], "read_file");

  const dumped = JSON.stringify(replay.spans) + readFileSync(jsonlPath, "utf8");
  for (const key of Object.values(hidden)) assert.equal(dumped.includes(key), false, key);
  for (const value of [userValue, emailValue, teamValue]) assert.equal(dumped.includes(value), false, value);
  for (const span of replay.spans) {
    assert.equal(span.resource["service.name"], "grok-cli");
    assert.equal(Object.hasOwn(span.resource, hidden.user), false);
    assert.equal(Object.hasOwn(span.resource, hidden.email), false);
    assert.equal(Object.hasOwn(span.resource, hidden.team), false);
  }
});
