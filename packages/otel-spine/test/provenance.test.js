import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createExporter } from "../src/export.js";
import { applyProvenance } from "../src/provenance.js";
import { loadFixture, replayRecords } from "../src/replay.js";
import { createIds, formatChain, openSpan } from "../src/spans.js";

const chain = "invoke_agent chief-of-staff > subagent worker > invoke_agent worker > chat grok-4.7 > execute_tool run_terminal_command";
const secretPrompt = "secret prompt text that must not appear";
const secretPath = "/tmp/tracefleet-secret-path";
const secretArgs = "secret tool arguments that must not appear";
const secretOutput = "secret tool output that must not appear";
const revision = "54c597b520600c4f9736206365da949a7ec0aeb8";
const digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function jsonlPath(name) {
  return join(mkdtempSync(join(tmpdir(), "tracefleet-prov-")), `${name}.jsonl`);
}

function readJsonl(path) {
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function relation(link) {
  return link?.attributes?.["tracefleet.prov.relation"];
}

function listen() {
  const bodies = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200);
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, bodies, port });
    });
  });
}

test("fixture replay keeps the parent chain and exports usage links", async () => {
  const capture = await listen();
  const path = jsonlPath("fixture");
  try {
    const exporter = createExporter({
      jsonlPath: path,
      otlpEndpoint: `http://127.0.0.1:${capture.port}/v1/traces`,
    });
    const fixtureDir = fileURLToPath(new URL("./fixtures/grok-1.0.100", import.meta.url));
    const replay = replayRecords(loadFixture(fixtureDir), { exporter });
    await exporter.flush();

    assert.equal(formatChain(replay.spans), chain);
    assert.equal(replay.spans.length, 5);
    assert.deepEqual(replay.root.links, []);
    assert.equal(replay.delegation.parentSpanId, replay.root.spanId);
    assert.equal(replay.worker.agent.parentSpanId, replay.delegation.spanId);

    const tool = replay.worker.toolSpans[0];
    const chat = replay.worker.llmSpans[0];
    assert.equal(tool.parentSpanId, chat.spanId);
    assert.deepEqual(tool.links, []);
    assert.equal(replay.delegation.attributes["gen_ai.conversation.id"], replay.delegation.attributes["tracefleet.session.id"]);
    assert.equal(tool.attributes["gen_ai.conversation.id"], tool.attributes["tracefleet.session.id"]);
    assert.equal(replay.delegation.attributes["tracefleet.prompt.id"], tool.attributes["tracefleet.prompt.id"]);

    const link = replay.delegation.links.find((item) => item.spanId === tool.spanId);
    assert.ok(link);
    assert.equal(link.traceId, tool.traceId);
    assert.equal(relation(link), "used");
    assert.equal(link.attributes.decision, undefined);
    assert.equal(link.attributes.source, undefined);
    assert.notEqual(link.spanId, replay.delegation.parentSpanId);

    const decision = tool.events.find((event) => event.name === "grok_code.tool_decision");
    assert.equal(decision.attributes.decision, "allow");
    assert.equal(decision.attributes.source, "allowed");

    const rows = readJsonl(path);
    const exported = rows.find((row) => row.spanId === replay.delegation.spanId);
    assert.deepEqual(exported.links, replay.delegation.links);
    const exportedTool = rows.find((row) => row.spanId === tool.spanId);
    assert.deepEqual(exportedTool.links, []);

    const posted = capture.bodies.map((body) => JSON.parse(body));
    const otlp = posted.find((body) => body.resourceSpans[0].scopeSpans[0].spans[0].spanId === replay.delegation.spanId);
    const otlpSpan = otlp.resourceSpans[0].scopeSpans[0].spans[0];
    const otlpLink = (otlpSpan.links ?? []).find((item) => item.spanId === tool.spanId);
    assert.ok(otlpLink);
    assert.equal(otlpLink.traceId, tool.traceId);
    const otlpRelation = otlpLink.attributes.find((item) => item.key === "tracefleet.prov.relation");
    assert.equal(otlpRelation.value.stringValue, "used");
  } finally {
    await new Promise((resolve) => capture.server.close(resolve));
  }
});

const fixtureDir = fileURLToPath(new URL("./fixtures/grok-1.0.100", import.meta.url));
const fixtureSession = "01a24e76-1fab-7d92-bfc7-096a0a252b68";

const fixtureAttributeKeys = [
  "access_kind",
  "cache_creation_tokens",
  "cache_read_tokens",
  "client_identifier",
  "compaction_count",
  "cost_usd_micros",
  "decision",
  "duration_ms",
  "duration_secs",
  "event.sequence",
  "from_model",
  "hook_count",
  "hook_rewrote",
  "input_tokens",
  "is_git_repo",
  "mcp_server_count",
  "memory_enabled",
  "model",
  "outcome",
  "output_tokens",
  "permission_mode",
  "plugin_count",
  "prompt.id",
  "prompt_length",
  "reasoning_tokens",
  "response_length",
  "screen_mode",
  "session.id",
  "skill_count",
  "source",
  "stop_reason",
  "success",
  "to_model",
  "tool_call_count",
  "tool_name",
  "tool_use_id",
  "turn_count",
  "turn_number",
];

const fixtureResourceKeys = [
  "app.entrypoint",
  "client.version",
  "grok_code.release_line",
  "grok_code.schema.version",
  "service.instance.id",
  "service.name",
  "service.version",
  "terminal.type",
];

function versionHits(value, path = "$") {
  const hits = [];
  if (!value || typeof value !== "object") return hits;
  if (Array.isArray(value)) {
    value.forEach((item, index) => hits.push(...versionHits(item, `${path}[${index}]`)));
    return hits;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === "vcs.ref.head.revision" || key === "artifact.hash" || key === "vcs.repository.url.full") {
      hits.push(`${path}.${key}`);
    }
    hits.push(...versionHits(child, `${path}.${key}`));
  }
  return hits;
}

test("the grok 1.0.100 capture has no file or skill revision", () => {
  const records = loadFixture(fixtureDir);
  const attributes = new Set();
  const resources = new Set();
  for (const record of records) {
    for (const key of Object.keys(record.attributes)) attributes.add(key);
    for (const key of Object.keys(record.resource ?? {})) resources.add(key);
  }
  assert.deepEqual([...attributes].sort(), fixtureAttributeKeys);
  assert.deepEqual([...resources].sort(), fixtureResourceKeys);
  assert.equal(records.some((record) => record.attributes.is_git_repo === true), true);
  assert.equal(records.find((record) => record.resource).resource["service.version"], "1.0.100 (a43f92cc35ed)");
  assert.equal(records.find((record) => record.resource).resource["client.version"], "1.0.100");
  assert.equal(records.find((record) => record.resource).resource["grok_code.schema.version"], "v1");
  const replay = replayRecords(records);
  assert.deepEqual(versionHits(replay.spans), []);
});

test("gen_ai.conversation.id repeats tracefleet.session.id", () => {
  const replay = replayRecords(loadFixture(fixtureDir));
  assert.equal(replay.root.attributes["tracefleet.session.id"], undefined);
  assert.equal(replay.root.attributes["gen_ai.conversation.id"], undefined);
  for (const span of [replay.delegation, replay.worker.agent, replay.worker.llmSpans[0], replay.worker.toolSpans[0]]) {
    assert.equal(span.attributes["tracefleet.session.id"], fixtureSession);
    assert.equal(span.attributes["gen_ai.conversation.id"], fixtureSession);
  }
  const ids = createIds();
  const late = openSpan({ kind: "agent", spec: { agentName: "worker" }, ids });
  late.attributes["tracefleet.session.id"] = fixtureSession;
  applyProvenance([late]);
  assert.equal(late.attributes["gen_ai.conversation.id"], fixtureSession);
});

test("a skill activation with a prompt id stays on the worker", () => {
  const records = [
    {
      eventName: "grok_code.user_prompt",
      sequence: 1,
      timeUnixNano: "10",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: null,
      attributes: {
        "event.sequence": 1,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        model: "grok-4.7",
        prompt_length: 1,
      },
    },
    {
      eventName: "grok_code.skill_activated",
      sequence: 2,
      timeUnixNano: "20",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: null,
      attributes: {
        "event.sequence": 2,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        "skill.name": "poteto-mode",
        skill_source: "https://example.invalid/skills/poteto-mode",
        trigger: "skill_tool",
      },
    },
  ];
  const replay = replayRecords(records);
  const chat = replay.worker.llmSpans[0];
  assert.equal(replay.worker.agent.attributes["gen_ai.skill.name"], "poteto-mode");
  assert.equal(replay.worker.agent.attributes["tracefleet.skill.name"], "poteto-mode");
  assert.equal(replay.worker.agent.attributes["gen_ai.skill.source.uri"], "https://example.invalid/skills/poteto-mode");
  assert.equal(replay.worker.agent.events.some((event) => event.name === "grok_code.skill_activated"), true);
  assert.equal(chat.attributes["gen_ai.skill.name"], undefined);
  assert.equal(chat.events.some((event) => event.name === "grok_code.skill_activated"), false);
});

test("a content-bearing input ref is replaced", () => {
  const secret = "secretprompttext";
  const ids = createIds();
  const span = openSpan({
    kind: "llm",
    spec: { model: "grok-4.7" },
    ids,
    attributes: {
      "tracefleet.prompt.id": "prompt-1",
      prompt: secret,
      "gen_ai.input.messages_ref": `https://example.invalid/${secret}`,
    },
  });
  applyProvenance([span]);
  assert.equal(JSON.stringify(span).includes(secret), false);
  assert.equal(span.attributes["gen_ai.input.messages_ref"], "urn:tracefleet:prompt:prompt-1");
});

test("tools without a prompt id are not linked to each other", () => {
  const records = [1, 2].map((index) => ({
    eventName: "grok_code.tool_result",
    sequence: index,
    timeUnixNano: String(index),
    sessionId: "sess",
    promptId: null,
    toolUseId: `tool-${index}`,
    attributes: {
      "event.sequence": index,
      "session.id": "sess",
      tool_name: "read_file",
      tool_use_id: `tool-${index}`,
    },
  }));
  const replay = replayRecords(records);
  assert.equal(replay.worker.toolSpans.length, 2);
  for (const tool of replay.worker.toolSpans) {
    assert.equal(tool.attributes["tracefleet.prompt.id"], undefined);
    assert.deepEqual(tool.links, []);
  }
});

test("two prompts stay on their chat spans", () => {
  const records = [1, 2].map((index) => ({
    eventName: "grok_code.user_prompt",
    sequence: index,
    timeUnixNano: String(index),
    sessionId: "sess",
    promptId: `prompt-${index}`,
    toolUseId: null,
    attributes: {
      "event.sequence": index,
      "session.id": "sess",
      "prompt.id": `prompt-${index}`,
      model: "grok-4.7",
      prompt_length: 1,
    },
  }));
  const replay = replayRecords(records);
  assert.equal(replay.worker.llmSpans.length, 2);
  assert.equal(replay.delegation.attributes["tracefleet.prompt.id"], undefined);
  assert.deepEqual(replay.delegation.links, []);
});

test("a later tool links to the earlier tool result and keeps its version", () => {
  const records = [
    {
      eventName: "grok_code.user_prompt",
      sequence: 1,
      timeUnixNano: "10",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: null,
      attributes: {
        "event.sequence": 1,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        model: "grok-4.7",
        prompt_length: 4,
      },
    },
    {
      eventName: "grok_code.tool_result",
      sequence: 2,
      timeUnixNano: "20",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: "tool-a",
      attributes: {
        "event.sequence": 2,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        tool_name: "read_file",
        tool_use_id: "tool-a",
        "vcs.ref.head.revision": revision,
        "artifact.hash": digest,
      },
    },
    {
      eventName: "grok_code.tool_result",
      sequence: 3,
      timeUnixNano: "30",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: "tool-b",
      attributes: {
        "event.sequence": 3,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        tool_name: "read_file",
        tool_use_id: "tool-b",
      },
    },
  ];
  const replay = replayRecords(records);
  const [earlier, later] = replay.worker.toolSpans;
  assert.equal(earlier.attributes["gen_ai.tool.call.id"], "tool-a");
  assert.equal(later.attributes["gen_ai.tool.call.id"], "tool-b");
  assert.deepEqual(earlier.links, []);
  const link = later.links.find((item) => item.spanId === earlier.spanId);
  assert.ok(link);
  assert.equal(link.traceId, earlier.traceId);
  assert.equal(relation(link), "used");
  assert.equal(link.attributes["vcs.ref.head.revision"], revision);
  assert.equal(link.attributes["artifact.hash"], digest);
  assert.equal(earlier.attributes["vcs.ref.head.revision"], revision);
  assert.equal(earlier.attributes["artifact.hash"], digest);
  assert.equal(later.links.some((item) => item.spanId === later.parentSpanId), false);
});

test("a skill span keeps the old name and emits the standard skill and version attributes", () => {
  const ids = createIds();
  const delegation = openSpan({
    kind: "subagent",
    spec: { agentName: "worker" },
    ids,
    attributes: {
      "tracefleet.delegated_by": "chief-of-staff",
      "tracefleet.session.id": "sess",
    },
  });
  const skill = openSpan({
    parent: delegation,
    kind: "skill",
    spec: {
      skillName: "poteto-mode",
      sourceUri: "https://example.invalid/skills/poteto-mode",
      revision,
      repositoryUrl: "https://example.invalid/tracefleet",
      hash: digest,
    },
    ids,
  });
  applyProvenance([delegation, skill]);
  assert.equal(skill.attributes["tracefleet.skill.name"], "poteto-mode");
  assert.equal(skill.attributes["gen_ai.skill.name"], "poteto-mode");
  assert.equal(skill.attributes["gen_ai.skill.source.uri"], "https://example.invalid/skills/poteto-mode");
  assert.equal(skill.attributes["vcs.ref.head.revision"], revision);
  assert.equal(skill.attributes["vcs.repository.url.full"], "https://example.invalid/tracefleet");
  assert.equal(skill.attributes["artifact.hash"], digest);
  assert.equal(delegation.attributes["gen_ai.conversation.id"], "sess");
  const link = delegation.links.find((item) => item.spanId === skill.spanId);
  assert.equal(relation(link), "used");
  assert.equal(link.attributes["vcs.ref.head.revision"], revision);
  assert.equal(link.attributes["artifact.hash"], digest);
  assert.equal(link.traceId, skill.traceId);
});

test("content gate fields are referenced and never inlined", async () => {
  const path = jsonlPath("content");
  const exporter = createExporter({ jsonlPath: path });
  const records = [
    {
      eventName: "grok_code.user_prompt",
      sequence: 1,
      timeUnixNano: "10",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: null,
      attributes: {
        "event.sequence": 1,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        model: "grok-4.7",
        prompt_length: 11,
        OTEL_LOG_USER_PROMPTS: secretPrompt,
        prompt: secretPrompt,
      },
    },
    {
      eventName: "grok_code.tool_decision",
      sequence: 2,
      timeUnixNano: "20",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: "tool-a",
      attributes: {
        "event.sequence": 2,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        tool_name: "read_file",
        tool_use_id: "tool-a",
        decision: "allow",
        source: "allowed",
        OTEL_LOG_TOOL_DETAILS: "1",
        tool_parameters: secretArgs,
        file_path: secretPath,
      },
    },
    {
      eventName: "grok_code.tool_result",
      sequence: 3,
      timeUnixNano: "30",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: "tool-a",
      attributes: {
        "event.sequence": 3,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        tool_name: "read_file",
        tool_use_id: "tool-a",
        OTEL_LOG_TOOL_CONTENT: "1",
        tool_input: secretArgs,
        tool_output: secretOutput,
        full_command: secretArgs,
      },
    },
    {
      eventName: "grok_code.assistant_response",
      sequence: 4,
      timeUnixNano: "40",
      sessionId: "sess",
      promptId: "prompt-1",
      toolUseId: null,
      attributes: {
        "event.sequence": 4,
        "session.id": "sess",
        "prompt.id": "prompt-1",
        response_length: 3,
        OTEL_LOG_ASSISTANT_RESPONSES: "1",
        response: secretOutput,
      },
    },
    {
      eventName: "grok_code.skill_activated",
      sequence: 5,
      timeUnixNano: "50",
      sessionId: "sess",
      promptId: null,
      toolUseId: null,
      attributes: {
        "event.sequence": 5,
        "session.id": "sess",
        skill_source: "bundled",
        trigger: "skill_tool",
        "skill.name": "poteto-mode",
        "gen_ai.skill.source.uri": "https://example.invalid/skills/poteto-mode",
        "vcs.ref.head.revision": revision,
      },
    },
  ];
  const replay = replayRecords(records, { exporter });
  await exporter.flush();
  const dumped = JSON.stringify(replay.spans) + readFileSync(path, "utf8");
  assert.equal(dumped.includes(secretPrompt), false);
  assert.equal(dumped.includes(secretPath), false);
  assert.equal(dumped.includes(secretArgs), false);
  assert.equal(dumped.includes(secretOutput), false);
  const chat = replay.worker.llmSpans[0];
  assert.equal(chat.attributes["gen_ai.input.messages_ref"].includes(secretPrompt), false);
  assert.match(chat.attributes["gen_ai.input.messages_ref"], /^urn:tracefleet:prompt:prompt-1$/);
  const promptEvent = chat.events.find((event) => event.name === "grok_code.user_prompt");
  assert.equal(promptEvent.attributes.prompt_length, 11);
  assert.equal(promptEvent.attributes.prompt, undefined);
  const tool = replay.worker.toolSpans[0];
  const decision = tool.events.find((event) => event.name === "grok_code.tool_decision");
  assert.equal(decision.attributes.decision, "allow");
  assert.equal(decision.attributes.source, "allowed");
  assert.equal(decision.attributes.file_path, undefined);
  assert.equal(decision.attributes.tool_parameters, undefined);
  for (const link of [...replay.delegation.links, ...tool.links]) {
    assert.equal(link.attributes.decision, undefined);
    assert.equal(link.attributes.source, undefined);
  }
  assert.equal(replay.worker.agent.attributes["gen_ai.skill.name"], "poteto-mode");
  assert.equal(replay.worker.agent.attributes["tracefleet.skill.name"], "poteto-mode");
  assert.equal(replay.worker.agent.attributes["gen_ai.skill.source.uri"], "https://example.invalid/skills/poteto-mode");
  assert.equal(replay.worker.agent.attributes["vcs.ref.head.revision"], revision);
  assert.equal(replay.worker.agent.attributes.skill_source, undefined);
  const skillEvent = replay.worker.agent.events.find((event) => event.name === "grok_code.skill_activated");
  assert.equal(skillEvent.attributes.skill_source, "bundled");
  assert.equal(skillEvent.attributes.trigger, "skill_tool");
});
