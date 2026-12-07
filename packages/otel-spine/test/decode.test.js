import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { decodeExportLogs } from "../src/decode-logs.js";
import { loadFixture } from "../src/replay.js";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.100");
const hashes = {
  "003_v__logs.bin": "0ea309e4c90f49cf3129904f654add7ab34d1a1ed2cfd5f392487685bec2a228",
  "005_v__logs.bin": "0319728255b7ae7fe13345e75aafa32dedfde273b64e4a88c76496d85a4d1279",
};
const eventNames = [
  "grok_code.session_start",
  "grok_code.model_switched",
  "grok_code.user_prompt",
  "grok_code.api_request",
  "grok_code.tool_decision",
  "grok_code.tool_result",
  "grok_code.api_request",
  "grok_code.turn_completed",
  "grok_code.assistant_response",
  "grok_code.session_end",
];

test("fixture bytes match the scrubbed capture", () => {
  for (const [name, hash] of Object.entries(hashes)) {
    const bytes = readFileSync(join(fixtureDir, name));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
  }
});

test("decoder yields the ten grok events with empty trace context", () => {
  const records = loadFixture(fixtureDir);
  assert.equal(records.length, 10);
  assert.deepEqual(records.map((record) => record.eventName), eventNames);
  assert.deepEqual(records.map((record) => record.sequence), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (const record of records) {
    assert.equal(record.traceId, "");
    assert.equal(record.spanId, "");
    assert.equal(record.flags, 0);
    assert.equal(record.sessionId, "01a24e76-1fab-7d92-bfc7-096a0a252b68");
  }
  assert.equal(records[2].promptId, "27169ee4-89c5-4924-a9e6-5672a3a7be7e");
  assert.equal(records[4].toolUseId, "call-2a4409e1-8146-4e31-b4d8-6459efcb0997-0");
  assert.equal(records[4].attributes.tool_name, "run_terminal_command");
  assert.equal(records[5].toolUseId, records[4].toolUseId);
  assert.equal(typeof records[3].attributes.input_tokens, "number");
  assert.equal(typeof records[3].attributes.output_tokens, "number");
  assert.equal(typeof records[3].attributes.cost_usd_micros, "number");
});

test("truncated export request fails closed", () => {
  assert.throws(() => decodeExportLogs(Buffer.from([0x0a, 0x05])), /truncated protobuf/);
});
