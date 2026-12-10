import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { decodeExportLogs } from "../src/decode-logs.js";
import { loadFixture } from "../src/replay.js";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.106");
const hashes = {
  "003_v__logs.bin": "6fc5c994501ad566d4563e166b984bafcbfa949f25fc30fe9adf43f729f4b161",
  "005_v__logs.bin": "5daa3bcb5bad351afc498531b3c89520f47c58f83ddae0cc034cf70edcad711b",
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
    assert.equal(record.sessionId, "01a26121-b375-7e33-8b7e-bf2f7149239d");
  }
  assert.equal(records[2].promptId, "3bbbaaf8-e60f-467a-9627-f782f7a51aca");
  assert.equal(records[4].toolUseId, "call-2dec67cb-f04a-420a-870e-9e5d1ad05e8f-0");
  assert.equal(records[4].attributes.tool_name, "run_terminal_command");
  assert.equal(records[5].toolUseId, records[4].toolUseId);
  assert.equal(typeof records[3].attributes.input_tokens, "number");
  assert.equal(typeof records[3].attributes.output_tokens, "number");
  assert.equal(typeof records[3].attributes.cost_usd_micros, "number");
});

test("truncated export request fails closed", () => {
  assert.throws(() => decodeExportLogs(Buffer.from([0x0a, 0x05])), /truncated protobuf/);
});
