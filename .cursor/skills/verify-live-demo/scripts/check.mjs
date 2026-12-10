#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { grafanaTraceUrl } from "../../../../packages/otel-spine/demo/live-server.mjs";
import { assertLoopback } from "../../../../packages/otel-spine/demo/paths.mjs";
import { formatTree } from "../../../../packages/otel-spine/src/spans.js";

const DEFAULT_LIVE_RUNS = "http://127.0.0.1:8790/runs";
const DEFAULT_TEMPO = "http://127.0.0.1:3200";
const RUN_BODY = '{"prompt":"reply with exactly: done","backend":"fixture"}';
const POLL_MS = 250;
const POLL_BUDGET_MS = 20000;
const EXPECTED = [
  "invoke_agent chief-of-staff",
  "subagent worker",
  "invoke_agent worker",
  "chat grok-4.7",
  "execute_tool run_terminal_command",
];
const EXPECTED_TEXT = EXPECTED.join(" > ");
const PROBES = [
  ["live", "http://127.0.0.1:8790/health"],
  ["tempo", "http://127.0.0.1:3200/ready"],
  ["grafana", "http://127.0.0.1:3001/api/health"],
];

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loopbackUrl(value, fallback) {
  if (typeof value === "string" && value.trim()) {
    try {
      return assertLoopback(value.trim());
    } catch {
      return assertLoopback(fallback);
    }
  }
  return assertLoopback(fallback);
}

function liveRunsUrl() {
  return loopbackUrl(process.env.TRACEFLEET_LIVE_RUNS_URL, DEFAULT_LIVE_RUNS).href;
}

function tempoTraceUrl(traceId) {
  const base = loopbackUrl(process.env.TRACEFLEET_TEMPO_URL, DEFAULT_TEMPO);
  return `${base.origin}/api/traces/${traceId}`;
}

function idText(value, bytes) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^[0-9a-fA-F]+$/.test(text) && text.length === bytes * 2) return text.toLowerCase();
  const decoded = Buffer.from(text, "base64");
  if (decoded.length !== bytes) return null;
  if (decoded.toString("base64").replace(/=+$/, "") !== text.replace(/=+$/, "")) return null;
  return decoded.toString("hex");
}

function attrValue(value) {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value !== "object") return "";
  if (Object.prototype.hasOwnProperty.call(value, "stringValue")) return value.stringValue;
  if (Object.prototype.hasOwnProperty.call(value, "intValue")) return value.intValue;
  if (Object.prototype.hasOwnProperty.call(value, "boolValue")) return value.boolValue;
  if (Object.prototype.hasOwnProperty.call(value, "doubleValue")) return value.doubleValue;
  return "";
}

function attrMap(raw) {
  if (Array.isArray(raw)) {
    const out = {};
    for (const item of raw) {
      if (!item || typeof item.key !== "string") continue;
      out[item.key] = attrValue(item.value);
    }
    return out;
  }
  if (raw && typeof raw === "object") return { ...raw };
  return {};
}

function timeText(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  return "0";
}

function field(obj, keys) {
  for (const key of keys) {
    if (obj[key] != null && obj[key] !== "") return obj[key];
  }
  return null;
}

function isSpan(node) {
  const id = field(node, ["spanId", "spanID"]);
  const name = field(node, ["name", "operationName"]);
  return typeof id === "string" && id.length > 0 && typeof name === "string" && name.length > 0;
}

function normalizeSpan(node) {
  const spanId = idText(field(node, ["spanId", "spanID"]), 8);
  const traceId = idText(field(node, ["traceId", "traceID"]), 16);
  const name = field(node, ["name", "operationName"]);
  if (!spanId || !traceId || typeof name !== "string") return null;
  const parent = idText(field(node, ["parentSpanId", "parentSpanID"]) ?? "", 8);
  const links = [];
  for (const link of Array.isArray(node.links) ? node.links : []) {
    if (!link || typeof link !== "object") continue;
    const linkSpan = idText(field(link, ["spanId", "spanID"]), 8);
    const linkTrace = idText(field(link, ["traceId", "traceID"]), 16);
    if (!linkSpan || !linkTrace) continue;
    links.push({
      traceId: linkTrace,
      spanId: linkSpan,
      attributes: attrMap(link.attributes),
    });
  }
  return {
    traceId,
    spanId,
    parentSpanId: parent,
    name,
    startTimeUnixNano: timeText(node.startTimeUnixNano),
    links,
  };
}

function spansFromDocument(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) spansFromDocument(item, out);
    return out;
  }
  if (isSpan(node)) {
    const span = normalizeSpan(node);
    if (span) out.push(span);
    return out;
  }
  for (const key of ["trace", "resourceSpans", "scopeSpans", "batches", "spans"]) {
    if (node[key] != null) spansFromDocument(node[key], out);
  }
  return out;
}

function spansFromText(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    return spansFromDocument(JSON.parse(trimmed));
  } catch {
    const spans = [];
    for (const line of text.split("\n")) {
      const row = line.trim();
      if (!row) continue;
      spans.push(...spansFromDocument(JSON.parse(row)));
    }
    return spans;
  }
}

function dedupe(spans) {
  const order = [];
  const byId = new Map();
  for (const span of spans) {
    const prev = byId.get(span.spanId);
    if (!prev) {
      order.push(span.spanId);
      byId.set(span.spanId, span);
      continue;
    }
    const seen = new Set(prev.links.map((link) => `${link.traceId}:${link.spanId}`));
    for (const link of span.links) {
      const key = `${link.traceId}:${link.spanId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      prev.links.push(link);
    }
  }
  return order.map((id) => byId.get(id));
}

function chainNames(spans) {
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const children = new Map();
  const roots = [];
  for (const span of spans) {
    if (span.parentSpanId && byId.has(span.parentSpanId)) {
      const list = children.get(span.parentSpanId) ?? [];
      list.push(span);
      children.set(span.parentSpanId, list);
    } else {
      roots.push(span);
    }
  }
  if (roots.length !== 1) return null;
  const ordered = [];
  const seen = new Set();
  let cursor = roots[0];
  while (cursor) {
    if (seen.has(cursor.spanId)) return null;
    seen.add(cursor.spanId);
    ordered.push(cursor);
    const kids = children.get(cursor.spanId) ?? [];
    if (kids.length > 1) return null;
    cursor = kids[0] ?? null;
  }
  if (ordered.length !== spans.length) return null;
  return ordered.map((span) => span.name);
}

function usedCount(spans) {
  let count = 0;
  for (const span of spans) {
    for (const link of span.links) {
      if (link.attributes["tracefleet.prov.relation"] === "used") count += 1;
    }
  }
  return count;
}

function hexTraceId(value) {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value) ? value : null;
}

function assess(spans, knownTraceId = null) {
  const failures = [];
  const ids = [...new Set(spans.map((span) => span.traceId).filter(Boolean))];
  const fromSpans = ids.length === 1 ? ids[0] : null;
  const traceId = fromSpans ?? hexTraceId(knownTraceId);
  if (spans.length > 0 && !fromSpans) failures.push("spans do not share one trace id");
  if (spans.length !== 5) failures.push(`span count ${spans.length}, expected 5`);
  const names = chainNames(spans);
  if (!names || names.join(" > ") !== EXPECTED_TEXT) {
    failures.push(`tree is not ${EXPECTED_TEXT}`);
  }
  const used = usedCount(spans);
  if (used < 1) failures.push("missing tracefleet.prov.relation=used link");
  const grafana = traceId && /^[0-9a-f]{32}$/.test(traceId) ? grafanaTraceUrl(traceId) : "-";
  return {
    traceId,
    spanCount: spans.length,
    used,
    tree: spans.length ? formatTree(spans) : "(none)",
    grafana,
    failures,
  };
}

function render(assessment, failures) {
  return [
    `trace=${assessment.traceId ?? "-"}`,
    `spans=${assessment.spanCount}`,
    `used=${assessment.used}`,
    "tree:",
    assessment.tree,
    `grafana=${assessment.grafana}`,
    `result=${failures.length ? "FAIL" : "PASS"}`,
    ...failures,
  ].join("\n");
}

function evidenceDir() {
  const override = process.env.TRACEFLEET_VERIFY_EVID;
  if (typeof override === "string" && override.trim()) return override.trim();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return join("/tmp/verify-live-demo", stamp);
}

function finish(spans, extra, raw, knownTraceId = null) {
  const assessment = assess(spans, knownTraceId);
  const failures = [...extra, ...assessment.failures];
  const block = render(assessment, failures);
  const dir = evidenceDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "evidence.txt");
  writeFileSync(path, `${block}\n`, { mode: 0o600 });
  if (raw) writeFileSync(join(dir, "trace.json"), raw, { mode: 0o600 });
  process.stdout.write(`${block}\nevidence=${path}\n`);
  return failures.length ? 1 : 0;
}

function readTrace(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return { spans: [], raw: "", failures: [`trace file not readable: ${file}`] };
  }
  try {
    return { spans: dedupe(spansFromText(raw)), raw, failures: [] };
  } catch {
    return { spans: [], raw, failures: ["trace file is not JSON"] };
  }
}

async function probe(url) {
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function liveReady() {
  try {
    const res = await fetch(PROBES[0][1], { redirect: "error", signal: AbortSignal.timeout(2000) });
    if (!res.ok) return false;
    const body = await res.json();
    const backend = body.backend === "fixture" || body.backend === "grok";
    return backend && body.port === 8790;
  } catch {
    return false;
  }
}

async function doctor() {
  const checks = [liveReady(), probe(PROBES[1][1]), probe(PROBES[2][1])];
  const results = await Promise.all(checks);
  let down = 0;
  for (let i = 0; i < PROBES.length; i += 1) {
    if (!results[i]) down += 1;
    process.stdout.write(`${PROBES[i][0]}=${results[i] ? "up" : "down"} ${PROBES[i][1]}\n`);
  }
  return down === 0 ? 0 : 1;
}

async function postRun() {
  let res;
  try {
    res = await fetch(liveRunsUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: RUN_BODY,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`live demo POST failed: ${message}`);
  }
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  if (res.status !== 202 || typeof body.traceId !== "string" || !/^[0-9a-f]{32}$/.test(body.traceId)) {
    const detail = typeof body.error === "string" ? body.error : `status ${res.status}`;
    throw new Error(`live demo POST failed: ${detail}`);
  }
  return body.traceId;
}

function pollBudgetMs() {
  const raw = process.env.TRACEFLEET_VERIFY_POLL_MS;
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return POLL_BUDGET_MS;
  const n = Number(raw.trim());
  if (n < POLL_MS || n > POLL_BUDGET_MS) return POLL_BUDGET_MS;
  return n;
}

async function pollTempo(traceId) {
  const url = tempoTraceUrl(traceId);
  const deadline = Date.now() + pollBudgetMs();
  let last = { spans: [], raw: "" };
  while (true) {
    let res = null;
    try {
      res = await fetch(url, {
        headers: { accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      res = null;
    }
    if (res && res.ok) {
      const raw = await res.text();
      let doc = null;
      try {
        doc = JSON.parse(raw);
      } catch {
        doc = null;
      }
      if (doc) {
        const spans = dedupe(spansFromDocument(doc));
        last = { spans, raw };
        if (spans.length >= 5) return { ...last, timedOut: false };
      }
    }
    if (Date.now() >= deadline) return { ...last, timedOut: true };
    await delay(POLL_MS);
  }
}

async function live() {
  let traceId;
  try {
    traceId = await postRun();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return finish([], [message], "");
  }
  const polled = await pollTempo(traceId);
  const extra = polled.timedOut ? ["tempo poll timed out before 5 spans"] : [];
  return finish(polled.spans, extra, polled.raw, traceId);
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "doctor") {
    process.exit(await doctor());
  }
  if (args.length === 2 && args[0] === "--trace") {
    const loaded = readTrace(args[1]);
    process.exit(finish(loaded.spans, loaded.failures, loaded.raw));
  }
  if (args.length === 0) {
    process.exit(await live());
  }
  process.stderr.write("usage: check.mjs [doctor | --trace <file>]\n");
  process.exit(2);
}

if (isDirectRun()) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
}
