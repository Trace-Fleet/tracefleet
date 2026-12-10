import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { replayDemo } from "../src/replay.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const replayScript = join(packageRoot, "src", "replay.js");
const chain = "invoke_agent chief-of-staff > subagent worker > invoke_agent worker > chat grok-4.7 > execute_tool run_terminal_command";

function runReplay() {
  const env = { ...process.env };
  delete env.TRACEFLEET_OTLP_ENDPOINT;
  return spawnSync(process.execPath, [replayScript], {
    cwd: packageRoot,
    env,
    encoding: "utf8",
  });
}

test("demo script prints one nested chief-of-staff to tool trace", () => {
  const first = runReplay();
  const second = runReplay();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, second.stderr);
  const firstLines = first.stdout.trim().split("\n");
  const secondLines = second.stdout.trim().split("\n");
  assert.deepEqual(firstLines.slice(0, -1), secondLines.slice(0, -1));
  const predictable = join(tmpdir(), "tracefleet-replay.jsonl");
  for (const line of [firstLines.at(-1), secondLines.at(-1)]) {
    assert.match(line, /^jsonl=\/.*tracefleet-replay-[^/]+\/spans\.jsonl$/);
    assert.notEqual(line.slice("jsonl=".length), predictable);
  }
  assert.notEqual(firstLines.at(-1), secondLines.at(-1));
  const lines = firstLines;
  assert.equal(lines[0], chain);
  assert.match(lines[1], /^trace=[0-9a-f]{32}$/);
  const traceId = lines[1].slice("trace=".length);
  assert.match(lines.at(-1), /^jsonl=\//);
  const tree = lines.slice(2, -1);
  const rows = tree.map((line) => {
    const match = /^( *)(.+) trace=([0-9a-f]{32}) span=([0-9a-f]{16}) parent=([0-9a-f]{16}|-)$/.exec(line);
    assert.ok(match, line);
    return {
      depth: match[1].length / 2,
      name: match[2],
      traceId: match[3],
      spanId: match[4],
      parent: match[5],
    };
  });
  assert.deepEqual(rows.map((row) => row.name), chain.split(" > "));
  assert.deepEqual(rows.map((row) => row.depth), [0, 1, 2, 3, 4]);
  let previous = "-";
  for (const row of rows) {
    assert.equal(row.traceId, traceId);
    assert.equal(row.parent, previous);
    previous = row.spanId;
  }
  const jsonlPath = lines.at(-1).slice("jsonl=".length);
  const spans = readFileSync(jsonlPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(spans.length, rows.length);
  assert.deepEqual(spans.map((span) => span.traceId), rows.map(() => traceId));
  assert.equal(spans.at(-1).attributes["gen_ai.tool.call.id"], "call-2dec67cb-f04a-420a-870e-9e5d1ad05e8f-0");
  assert.equal(statSync(jsonlPath).mode & 0o077, 0);
});

test("replayDemo can run twice without reusing a temp file", async () => {
  const first = await replayDemo();
  const second = await replayDemo();
  assert.notEqual(first.jsonlPath, second.jsonlPath);
  assert.equal(readFileSync(first.jsonlPath, "utf8").trim().split("\n").length, first.spans.length);
  assert.equal(readFileSync(second.jsonlPath, "utf8").trim().split("\n").length, second.spans.length);
  assert.equal(statSync(first.jsonlPath).mode & 0o077, 0);
  assert.equal(statSync(second.jsonlPath).mode & 0o077, 0);
});
