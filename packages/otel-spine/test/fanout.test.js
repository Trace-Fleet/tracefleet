import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createExporter } from "../src/export.js";
import { loadFixture, replayRecords } from "../src/replay.js";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "grok-1.0.106");
const records = loadFixture(fixtureDir);

function jsonlPath(name) {
  return join(mkdtempSync(join(tmpdir(), "tracefleet-fanout-")), `${name}.jsonl`);
}

function listen(handler) {
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function close(server) {
  for (const socket of server.connections ?? []) socket.destroy();
  return new Promise((resolve) => server.close(() => resolve()));
}

test("a refused otlp endpoint still leaves every span in jsonl", async () => {
  const probe = await listen(() => {});
  const { port } = probe.address();
  await close(probe);
  const path = jsonlPath("refused");
  const started = Date.now();
  const exporter = createExporter({
    jsonlPath: path,
    otlpEndpoint: `http://127.0.0.1:${port}/v1/traces`,
    otlpTimeoutMs: 200,
  });
  const replay = replayRecords(records, { exporter });
  await exporter.flush();
  assert.ok(Date.now() - started < 2000);
  const lines = readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, replay.spans.length);
  assert.deepEqual(lines.map((line) => line.name), replay.spans.map((span) => span.name));
});

test("a hanging otlp endpoint does not block the jsonl export", async () => {
  const sockets = new Set();
  const server = await listen((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  const { port } = server.address();
  const path = jsonlPath("hang");
  const started = Date.now();
  try {
    const exporter = createExporter({
      jsonlPath: path,
      otlpEndpoint: `http://127.0.0.1:${port}/v1/traces`,
      otlpTimeoutMs: 200,
    });
    const replay = replayRecords(records, { exporter });
    await exporter.flush();
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2000, `elapsed ${elapsed}`);
    const lines = readFileSync(path, "utf8").trim().split("\n");
    assert.equal(lines.length, replay.spans.length);
    const traceIds = new Set(lines.map((line) => JSON.parse(line).traceId));
    assert.equal(traceIds.size, 1);
  } finally {
    for (const socket of sockets) socket.destroy();
    await close(server);
  }
});
