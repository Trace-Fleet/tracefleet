import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createExporter } from "../src/export.js";
import { loadFixture, replayRecords } from "../src/replay.js";
import { createIds, openSpan } from "../src/spans.js";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.100");
const toolUseId = "call-2a4409e1-8146-4e31-b4d8-6459efcb0997-0";

test("tool events and api token counts land on the matching spans", () => {
  const records = loadFixture(fixtureDir);
  const replay = replayRecords(records);
  const llm = replay.worker.llmSpans[0];
  const tool = replay.worker.toolSpans[0];
  assert.equal(llm.name, "chat grok-4.7");
  assert.equal(llm.attributes["gen_ai.operation.name"], "chat");
  assert.equal(llm.attributes["gen_ai.request.model"], "grok-4.7");
  assert.equal(llm.parentSpanId, replay.worker.agent.spanId);
  assert.equal(tool.name, "execute_tool run_terminal_command");
  assert.equal(tool.attributes["gen_ai.tool.name"], "run_terminal_command");
  assert.equal(tool.attributes["gen_ai.tool.call.id"], toolUseId);
  assert.equal(tool.parentSpanId, llm.spanId);

  assert.deepEqual(
    tool.events.map((event) => event.name),
    ["grok_code.tool_decision", "grok_code.tool_result"],
  );
  for (const event of tool.events) {
    assert.equal(event.attributes.tool_use_id, toolUseId);
  }

  const apiRecords = records.filter((record) => record.eventName === "grok_code.api_request");
  const apiEvents = llm.events.filter((event) => event.name === "grok_code.api_request");
  assert.equal(apiEvents.length, apiRecords.length);
  assert.deepEqual(
    apiEvents.map((event) => event.sequence),
    apiRecords.map((record) => record.sequence),
  );
  for (let i = 0; i < apiRecords.length; i += 1) {
    assert.equal(apiEvents[i].attributes.input_tokens, apiRecords[i].attributes.input_tokens);
    assert.equal(apiEvents[i].attributes.output_tokens, apiRecords[i].attributes.output_tokens);
    assert.equal(apiEvents[i].attributes.cost_usd_micros, apiRecords[i].attributes.cost_usd_micros);
  }
  const sum = (key) => apiRecords.reduce((total, record) => total + record.attributes[key], 0);
  assert.equal(llm.attributes["gen_ai.usage.input_tokens"], sum("input_tokens"));
  assert.equal(llm.attributes["gen_ai.usage.output_tokens"], sum("output_tokens"));
  assert.equal(llm.attributes.cost_usd_micros, sum("cost_usd_micros"));
  assert.deepEqual(
    llm.events.map((event) => event.name),
    [
      "grok_code.user_prompt",
      "grok_code.api_request",
      "grok_code.api_request",
      "grok_code.turn_completed",
      "grok_code.assistant_response",
    ],
  );
  assert.deepEqual(
    replay.worker.agent.events.map((event) => event.name),
    ["grok_code.session_start", "grok_code.model_switched", "grok_code.session_end"],
  );
});

test("identity attributes are dropped before a span is recorded", async () => {
  const hidden = {
    email: ["user", "email"].join("."),
    team: ["team", "id"].join("."),
    user: ["user", "id"].join("."),
  };
  const records = [
    {
      eventName: "grok_code.session_start",
      sequence: 0,
      timeUnixNano: "10",
      sessionId: "session",
      promptId: null,
      toolUseId: null,
      attributes: {
        "event.sequence": 0,
        "session.id": "session",
        [hidden.email]: "hidden-value",
        [hidden.team]: "hidden-value",
        [hidden.user]: "hidden-value",
      },
      resource: {
        "service.name": "grok-cli",
        [hidden.email]: "hidden-value",
      },
    },
  ];
  const dir = mkdtempSync(join(tmpdir(), "tracefleet-attach-"));
  const jsonlPath = join(dir, "spans.jsonl");
  const exporter = createExporter({ jsonlPath });
  const replay = replayRecords(records, { exporter });
  await exporter.flush();
  const dumped = JSON.stringify(replay.spans) + readFileSync(jsonlPath, "utf8");
  assert.equal(dumped.includes("hidden-value"), false);
  assert.equal(dumped.includes(hidden.email), false);
  assert.equal(dumped.includes(hidden.team), false);
  assert.equal(dumped.includes(hidden.user), false);
  assert.equal(replay.worker.agent.attributes["tracefleet.session.id"], "session");
});

test("a skill span nests under its agent", () => {
  const ids = createIds();
  const agent = openSpan({ kind: "agent", spec: { agentName: "worker" }, ids });
  const skill = openSpan({
    parent: agent,
    kind: "skill",
    spec: { skillName: "poteto-mode" },
    ids,
  });
  assert.equal(skill.name, "skill poteto-mode");
  assert.equal(skill.parentSpanId, agent.spanId);
  assert.equal(skill.traceId, agent.traceId);
  assert.equal(skill.attributes["tracefleet.skill.name"], "poteto-mode");
});
