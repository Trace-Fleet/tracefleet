import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createExporter } from "../src/export.js";
import {
  DEFAULT_MEM_WINDOW_MS,
  chooseResident,
  liveLimits,
  pageSpans,
} from "../src/live-bounds.js";

const WINDOW = DEFAULT_MEM_WINDOW_MS;
const NOW = 20_000_000_000;

function at(ms, id, status) {
  const nano = (BigInt(ms) * 1000000n).toString();
  return {
    spanId: id,
    traceId: "trace",
    name: id,
    endTimeUnixNano: nano,
    startTimeUnixNano: nano,
    status,
    attributes: {},
    events: [],
  };
}

test("the memory window defaults to 8 hours", () => {
  assert.equal(DEFAULT_MEM_WINDOW_MS, 28_800_000);
  assert.equal(liveLimits({}).windowMs, 28_800_000);
  assert.equal(liveLimits({ TRACEFLEET_LIVE_MEM_WINDOW_MS: "1000" }).windowMs, 1000);
  assert.equal(liveLimits({ TRACEFLEET_LIVE_MEM_WINDOW_MS: "nope" }).windowMs, 28_800_000);
});

test("a closed span 8h-1ms old stays and 8h+1ms is evicted", () => {
  const stay = at(NOW - WINDOW + 1, "stay", { code: "ok" });
  const edge = at(NOW - WINDOW, "edge", { code: "ok" });
  const drop = at(NOW - WINDOW - 1, "drop", { code: "error", message: "tool failed" });
  const open = at(NOW - WINDOW - 1, "open");
  const choice = chooseResident([stay, edge, drop, open], NOW, WINDOW);
  assert.deepEqual(choice.keep.map((span) => span.spanId), ["stay", "edge", "open"]);
  assert.deepEqual(choice.evict.map((span) => span.spanId), ["drop"]);
  assert.equal(choice.cutoff, NOW - WINDOW);
  assert.equal(drop.status.message, "tool failed");
});

test("pages are filtered by time and offset", () => {
  const rows = [at(10, "b", { code: "ok" }), at(30, "c", { code: "ok" }), at(20, "a", { code: "ok" })];
  const page = pageSpans(rows, { from: 20, to: 30, offset: 1, limit: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.offset, 1);
  assert.equal(page.limit, 1);
  assert.deepEqual(page.spans.map((span) => span.spanId), ["c"]);
});

test("reconcile keeps the latest row for each span id", () => {
  const dir = mkdtempSync(join(tmpdir(), "tracefleet-bounds-"));
  try {
    const exporter = createExporter({ jsonlPath: join(dir, "spans.jsonl") });
    const span = at(NOW, "span", { code: "ok" });
    exporter.spill(span);
    exporter.spill(span);
    span.status = { code: "error", message: "later" };
    exporter.spill(span);
    const rows = exporter.reconcile([span]);
    const lines = readFileSync(exporter.jsonlPath, "utf8").trim().split("\n");
    assert.equal(rows.length, 1);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).status.code, "error");
    assert.equal(JSON.parse(lines[0]).status.message, "later");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
