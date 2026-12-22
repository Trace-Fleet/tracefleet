import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { decodeExportLogs } from "../src/decode-logs.js";
import {
  createDegradeWatch,
  degradationLink,
  degradeConfig,
  degradeScenario,
  providerOf,
  signalFromRecord,
} from "../src/degrade.js";
import { configuredOtlpEndpoint, createExporter, latestSpanRows, serializeSpan } from "../src/export.js";
import { publicAttributes } from "../src/identity.js";
import { chooseResident, liveLimits, pageSpans, spanIsOpen } from "../src/live-bounds.js";
import { applyProvenance, considerTime, createGrokSession, openSpan, openWorkerSpan, preferredSpanAttributes, selectLiveDelegation, traceEnv } from "../src/index.js";
import { applyWorktreeStamp, readWorktree, withWorktreeResource } from "../src/stamp.js";
import { enclose } from "../src/spans.js";
import { assertLoopback, assertOutsideRepo, tracefleetStateDir } from "./paths.mjs";
import { defaultStyle } from "./accessibility.mjs";

export const DEFAULT_LOG_PORT = 0;
export const DEFAULT_LIVE_PORT = 8790;
const OUTPUT_LIMIT = 64000;
const LOG_LIMIT = 8 * 1024 * 1024;
const VISIBLE_KEYS = [
  "gen_ai.operation.name",
  "gen_ai.agent.name",
  "gen_ai.request.model",
  "gen_ai.tool.name",
  "gen_ai.tool.call.id",
  "gen_ai.usage.input_tokens",
  "gen_ai.usage.output_tokens",
  "tracefleet.delegated_to",
  "tracefleet.delegated_by",
  "tracefleet.session.id",
  "tracefleet.prompt.id",
  "vcs.ref.head.revision",
  "vcs.repository.url.full",
];

const DEFAULT_STYLE_SLOT = '<style id="a11y-defaults"></style>';

function renderPage() {
  const html = readFileSync(fileURLToPath(new URL("./live.html", import.meta.url)), "utf8");
  if (!html.includes(DEFAULT_STYLE_SLOT)) throw new Error("live.html lost its a11y-defaults style slot");
  return Buffer.from(html.replace(DEFAULT_STYLE_SLOT, `<style id="a11y-defaults">${defaultStyle()}</style>`));
}

export const livePage = renderPage();
export const accessibilityModule = readFileSync(fileURLToPath(new URL("./accessibility.mjs", import.meta.url)));
const fixtureWorker = fileURLToPath(new URL("./fixture-worker.mjs", import.meta.url));

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function yieldNow() {
  return new Promise((resolve) => setImmediate(resolve));
}

function whole(value, name, max) {
  if (value == null || value === "") return undefined;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) throw new Error(`bad ${name}`);
  const number = Number(text);
  if (number > max) throw new Error(`bad ${name}`);
  return number;
}

function grokOnPath(env) {
  const entries = String(env.PATH || "").split(":");
  for (const dir of entries) {
    if (!dir) continue;
    try {
      accessSync(join(dir, "grok"), constants.X_OK);
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

function explicitBackend(requested, env) {
  const choice = requested == null || requested === "" ? env.TRACEFLEET_LIVE_BACKEND : requested;
  if (choice == null || choice === "") return null;
  if (choice === "grok" || choice === "fixture") return choice;
  throw new Error("backend must be grok or fixture");
}

function resolveGap(value, env) {
  const raw = value == null || value === "" ? env.TRACEFLEET_FIXTURE_GAP_MS : value;
  return whole(raw, "fixture gap", 600000) ?? null;
}

function resolveEndpoint(options, env) {
  if (Object.prototype.hasOwnProperty.call(options, "otlpEndpoint")) {
    if (options.otlpEndpoint == null) return null;
    if (typeof options.otlpEndpoint !== "string" || !options.otlpEndpoint.trim()) return null;
    return options.otlpEndpoint.trim();
  }
  return configuredOtlpEndpoint(env);
}

export function grafanaTraceUrl(traceId) {
  return `http://127.0.0.1:3001/d/tracefleet-replay?var-traceId=${traceId}`;
}

function randomIds() {
  const issued = new Set();
  const reserved = new Set();
  function take(bytes) {
    let value = "";
    do {
      value = randomBytes(bytes).toString("hex");
    } while (issued.has(value) || reserved.has(value) || /^0+$/.test(value));
    issued.add(value);
    reserved.delete(value);
    return value;
  }
  return {
    traceId() {
      return take(16);
    },
    spanId() {
      return take(8);
    },
    reserve(id) {
      if (typeof id === "string" && id.length > 0 && !issued.has(id)) reserved.add(id);
    },
    claim(id) {
      if (typeof id === "string" && id.length > 0 && !issued.has(id)) {
        issued.add(id);
        reserved.delete(id);
        return id;
      }
      return take(8);
    },
  };
}

function durationMs(span) {
  if (span.startTimeUnixNano == null || span.endTimeUnixNano == null) return null;
  const start = BigInt(span.startTimeUnixNano);
  const end = BigInt(span.endTimeUnixNano);
  if (end < start) return 0;
  return Number((end - start) / 1000000n);
}

function spanView(span, run, spans = run.spans) {
  const parent = spans.find((item) => item.spanId === span.parentSpanId);
  const parentName = parent
    ? parent.name
    : (span.parentSpanId ? run.labels.get(span.parentSpanId) ?? null : null);
  const source = publicAttributes(span.attributes);
  const attributes = {};
  for (const key of VISIBLE_KEYS) {
    if (source[key] !== undefined) attributes[key] = source[key];
  }
  return {
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    parentName,
    name: span.name,
    status: span.status?.code || "running",
    statusMessage: span.status?.message || null,
    durationMs: durationMs(span),
    attributes,
  };
}

function createQueue() {
  const items = [];
  let waiter = null;
  let closed = false;
  return {
    push(item) {
      items.push(item);
      if (waiter) {
        const resolve = waiter;
        waiter = null;
        resolve();
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (waiter) {
        const resolve = waiter;
        waiter = null;
        resolve();
      }
    },
    async next() {
      while (items.length === 0 && !closed) {
        await new Promise((resolve) => {
          waiter = resolve;
        });
      }
      if (items.length === 0) return null;
      return items.shift();
    },
  };
}

function signalGroup(child, signal) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      return;
    }
  }
}

function childClosed(child) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      resolve(code);
    };
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code));
  });
}

export function settleSpanStatus(span, status, message) {
  const current = span.status?.code;
  if (current === "ok" || current === "error") return;
  const code = status === "done" ? "ok" : "error";
  span.status = code === "error" ? { code, ...(message ? { message } : {}) } : { code: "ok" };
}

function bind(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener("listening", onListen);
      reject(error);
    };
    const onListen = () => {
      server.removeListener("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListen);
    server.listen(port, "127.0.0.1");
  });
}

async function listen(server, port, fallback) {
  try {
    await bind(server, port);
  } catch (error) {
    if (error && error.code === "EADDRINUSE" && fallback && port !== 0) {
      await bind(server, 0);
      return;
    }
    throw error;
  }
}

function closeServer(server) {
  return new Promise((resolve) => {
    try {
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      server.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

function readLimited(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("body too large"), { status: 400 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

export async function startLive(options = {}) {
  const env = options.env ?? process.env;
  const exportEndpoint = resolveEndpoint(options, env);
  if (exportEndpoint) assertLoopback(exportEndpoint);
  const stateDir = assertOutsideRepo(options.stateDir ?? tracefleetStateDir(env));
  const callerBackend = explicitBackend(options.backend, env);
  const grokAvailable = grokOnPath(env);
  const clock = typeof options.now === "function" ? options.now : () => Date.now();
  const started = selectLiveDelegation({
    explicitBackend: callerBackend,
    env,
    now: clock(),
    grokAvailable,
  });
  const backend = started.backend;
  const gapMs = resolveGap(options.fixtureGapMs, env);
  const livePort = whole(options.port ?? env.TRACEFLEET_LIVE_PORT, "port", 65535) ?? DEFAULT_LIVE_PORT;
  const logRequest = whole(options.logPort ?? env.TRACEFLEET_LOG_PORT, "log port", 65535) ?? DEFAULT_LOG_PORT;
  const degrade = createDegradeWatch(degradeConfig(env));
  const scenario = degradeScenario(env.TRACEFLEET_DEGRADE);
  const windowMs = Number.isSafeInteger(options.memWindowMs) && options.memWindowMs >= 0
    ? options.memWindowMs
    : liveLimits(env).windowMs;
  const boundsIntervalMs = Number.isSafeInteger(options.boundsIntervalMs) && options.boundsIntervalMs > 0
    ? options.boundsIntervalMs
    : 1000;
  const incidents = new Map();
  const runs = [];
  const clients = new Set();
  const children = new Set();
  let active = null;
  let shuttingDown = false;
  let grokSink = null;

  function frame(payload) {
    return `data: ${JSON.stringify(payload)}\n\n`;
  }

  function emit(payload) {
    const body = frame(payload);
    for (const res of clients) {
      try {
        res.write(body);
      } catch {
        clients.delete(res);
      }
    }
  }

  function runEvent(run) {
    return {
      type: "run",
      runId: run.id,
      traceId: run.traceId,
      prompt: run.prompt,
      backend: run.backend,
      status: run.status,
      grafanaUrl: exportEndpoint ? grafanaTraceUrl(run.traceId) : null,
    };
  }

  function publish(run, spans) {
    const source = spans || run.spans;
    const seen = new Set();
    for (const span of source) {
      if (!span || seen.has(span)) continue;
      seen.add(span);
      emit({ type: "span", runId: run.id, span: spanView(span, run, source) });
    }
  }

  function emitOutput(run, text) {
    if (!text) return;
    const room = OUTPUT_LIMIT - run.output.length;
    if (room <= 0) return;
    const slice = text.slice(0, room);
    run.output += slice;
    emit({ type: "output", runId: run.id, text: slice });
  }

  function incidentLines(run, spanIds) {
    let text = "";
    try {
      text = readFileSync(join(run.dir, "spans.jsonl"), "utf8");
    } catch {
      return [];
    }
    if (!text.trim()) return [];
    const lines = [];
    for (const line of text.trim().split("\n")) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (row.traceId !== run.traceId) continue;
      const degraded = (row.events || []).some((event) => event.name === "tracefleet.provider.degraded");
      if (spanIds.has(row.spanId) || degraded) lines.push(line);
    }
    return lines;
  }

  function writeIncident(run, finding, link) {
    if (!run.dir) return null;
    const key = `${finding.provider}|${finding.kind}|${finding.classification}`;
    if (!run.incidentIds) run.incidentIds = new Map();
    if (!run.incidentIds.has(key)) run.incidentIds.set(key, randomBytes(8).toString("hex"));
    const id = run.incidentIds.get(key);
    const dir = join(run.dir, "incidents");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}.json`);
    const spanIds = new Set(finding.spanIds);
    const spans = run.spans.filter((span) => spanIds.has(span.spanId) || (span.events || []).some((event) => event.name === "tracefleet.provider.degraded"));
    const body = {
      id,
      traceId: run.traceId,
      spanIds: [...spanIds],
      provider: finding.provider,
      kind: finding.kind,
      classification: finding.classification,
      windowStart: finding.windowStart,
      windowEnd: finding.windowEnd,
      count: finding.count,
      windowMs: finding.windowMs,
      link,
      spans: spans.map((span) => serializeSpan(span)),
      lines: incidentLines(run, spanIds),
    };
    const fd = openSync(file, "w", 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify(body)}\n`);
    } finally {
      closeSync(fd);
    }
    incidents.set(`${run.id}/${id}`, { runId: run.id, id, file });
    return `/runs/${run.id}/incidents/${id}`;
  }

  function refreshIncidents(run) {
    if (!run.incidentIds) return;
    for (const id of run.incidentIds.values()) {
      const saved = incidents.get(`${run.id}/${id}`);
      if (!saved) continue;
      let body;
      try {
        body = JSON.parse(readFileSync(saved.file, "utf8"));
      } catch {
        continue;
      }
      body.lines = incidentLines(run, new Set(body.spanIds || []));
      const fd = openSync(saved.file, "w", 0o600);
      try {
        writeFileSync(fd, `${JSON.stringify(body)}\n`);
      } finally {
        closeSync(fd);
      }
    }
  }

  function stamp(span, finding, link, now) {
    const attributes = publicAttributes({
      "tracefleet.degradation.provider": finding.provider,
      "tracefleet.degradation.kind": finding.kind,
      "tracefleet.degradation.classification": finding.classification,
      "tracefleet.degradation.count": finding.count,
      "tracefleet.degradation.window_ms": finding.windowMs,
      "tracefleet.degradation.link": link,
    });
    const existing = (span.events || []).find((event) => event.name === "tracefleet.provider.degraded"
      && event.attributes?.["tracefleet.degradation.kind"] === finding.kind
      && event.attributes?.["tracefleet.degradation.classification"] === finding.classification
      && event.attributes?.["tracefleet.degradation.provider"] === finding.provider);
    if (existing) {
      existing.attributes = attributes;
      return;
    }
    span.events.push({
      name: "tracefleet.provider.degraded",
      timeUnixNano: (BigInt(now) * 1000000n).toString(),
      attributes,
    });
  }

  function syncDegrade(run, now) {
    const found = degrade.findings(now).filter((item) => item.runIds.includes(run.id));
    if (!found.length) return;
    const items = [];
    for (const finding of found) {
      const link = degradationLink({
        traceId: run.traceId,
        windowStart: finding.windowStart,
        windowEnd: finding.windowEnd,
        padMs: degrade.config.padMs,
      });
      const targets = run.spans.filter((span) => finding.spanIds.includes(span.spanId));
      if (run.root) targets.push(run.root);
      for (const span of targets) stamp(span, finding, link, now);
      const download = writeIncident(run, finding, link);
      items.push({
        runId: run.id,
        provider: finding.provider,
        kind: finding.kind,
        classification: finding.classification,
        count: finding.count,
        windowMs: finding.windowMs,
        windowStart: finding.windowStart,
        windowEnd: finding.windowEnd,
        reason: finding.reason,
        link,
        download,
      });
    }
    emit({ type: "degradation", items });
  }

  function maybeInject(run, span, now) {
    if (!scenario || run.degradeInjected || span.kind !== "llm") return;
    run.degradeInjected = true;
    if (scenario === "stall") {
      degrade.armStall(span, run.id, now, degrade.config.stallMs);
      return;
    }
    const count = scenario === "timeout" ? degrade.config.timeoutMin : scenario === "local" ? 1 : degrade.config.errorBurst;
    const signal = scenario === "timeout" ? "timeout" : scenario === "local" ? "local" : "upstream";
    for (let i = 0; i < count; i += 1) {
      degrade.noteSignal({
        provider: providerOf(span.attributes),
        signal,
        runId: run.id,
        spanId: span.spanId,
        traceId: span.traceId,
        now,
      });
    }
  }

  function transcript(record) {
    if (record.eventName === "grok_code.model_switched") {
      const model = record.attributes?.to_model;
      return typeof model === "string" && model ? `model ${model}\n` : null;
    }
    if (record.eventName === "grok_code.tool_result") {
      const tool = typeof record.attributes?.tool_name === "string" ? record.attributes.tool_name : "tool";
      const ok = record.attributes?.success === false ? "error" : "ok";
      return `${tool} ${ok}\n`;
    }
    if (record.eventName === "grok_code.assistant_response") return "assistant response\n";
    return null;
  }

  function markClosed(span) {
    if (span.status?.code === "error") return;
    const names = new Set((span.events ?? []).map((event) => event.name));
    if (span.kind === "tool" && names.has("grok_code.tool_result")) span.status = { code: "ok" };
    if (span.kind === "llm" && names.has("grok_code.assistant_response")) span.status = { code: "ok" };
    if (span.kind === "agent" && names.has("grok_code.session_end")) span.status = { code: "ok" };
  }

  function readClock() {
    const value = clock();
    if (typeof value === "number" && Number.isFinite(value)) return value;
    return Date.now();
  }

  function remember(run, span) {
    if (span?.spanId && span.name) run.labels.set(span.spanId, span.name);
  }

  function spillSpan(run, span) {
    if (!run.exporter || !span) return;
    if (run.resource) {
      const stamped = span.resource;
      const keep = stamped && stamped !== run.resource
        && (stamped["vcs.ref.head.revision"] || stamped["vcs.repository.url.full"]);
      span.resource = keep ? withWorktreeResource(run.resource, stamped) : run.resource;
    }
    remember(run, span);
    run.exporter.spill(span);
  }

  function heldSpan(run, spanId) {
    if (!spanId) return null;
    const resident = run.spans.find((item) => item.spanId === spanId);
    if (resident) return resident;
    if (run.root?.spanId === spanId) return run.root;
    if (run.delegation?.spanId === spanId) return run.delegation;
    if (run.worker?.spanId === spanId) return run.worker;
    return run.session?.spanById?.(spanId) ?? null;
  }

  function trackedSpans(run) {
    const out = [];
    const seen = new Set();
    function add(span) {
      if (!span || seen.has(span.spanId)) return;
      seen.add(span.spanId);
      out.push(span);
    }
    for (const span of run.spans) add(span);
    add(run.root);
    add(run.delegation);
    add(run.worker);
    for (const span of run.session?.spans?.() ?? []) add(span);
    return out;
  }

  function foldIntoParents(run, span) {
    const updated = [];
    let parentId = span.parentSpanId;
    const seen = new Set();
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = heldSpan(run, parentId);
      if (!parent) break;
      considerTime(parent, span.startTimeUnixNano);
      considerTime(parent, span.endTimeUnixNano);
      updated.push(parent);
      parentId = parent.parentSpanId;
    }
    return updated;
  }

  function spillOpen(run) {
    if (!run.exporter) return;
    for (const span of run.spans) {
      if (spanIsOpen(span)) spillSpan(run, span);
    }
  }

  function persist(run) {
    if (!run.exporter || !run.spans) return;
    const now = readClock();
    const folded = [];
    for (const span of [...run.spans]) folded.push(...foldIntoParents(run, span));
    for (const parent of folded) {
      if (chooseResident([parent], now, windowMs).evict.length === 0) {
        if (!run.spans.includes(parent)) run.spans.push(parent);
      } else {
        spillSpan(run, parent);
      }
    }
    const choice = chooseResident(run.spans, now, windowMs);
    for (const span of run.spans) {
      if (!spanIsOpen(span)) spillSpan(run, span);
    }
    if (choice.evict.length === 0) return;
    for (const span of choice.keep) {
      if (spanIsOpen(span)) spillSpan(run, span);
    }
    if (!run.spilledIds) run.spilledIds = new Set();
    let added = 0;
    for (const span of choice.evict) {
      remember(run, span);
      if (run.spilledIds.has(span.spanId)) continue;
      run.spilledIds.add(span.spanId);
      added += 1;
    }
    run.spans = choice.keep;
    if (added === 0 && run.boundaryMs === choice.cutoff) return;
    run.spilled += added;
    run.boundaryMs = choice.cutoff;
    emit({
      type: "bounds",
      runId: run.id,
      boundaryMs: choice.cutoff,
      spilled: run.spilled,
    });
  }

  function storedRows(run) {
    let text = "";
    if (run.dir) {
      try {
        text = readFileSync(join(run.dir, "spans.jsonl"), "utf8");
      } catch {
        text = "";
      }
    }
    const rows = latestSpanRows(text);
    const byId = new Map(rows.map((row) => [row.spanId, row]));
    const order = rows.map((row) => row.spanId);
    for (const span of run.spans) {
      const row = serializeSpan(span);
      if (!byId.has(row.spanId)) order.push(row.spanId);
      byId.set(row.spanId, row);
    }
    return order.map((id) => byId.get(id));
  }

  function queryWhole(value, max) {
    if (value == null || value === "") return null;
    try {
      const parsed = whole(value, "query", max);
      return parsed == null ? null : parsed;
    } catch {
      throw httpError(400, "bad request");
    }
  }

  function note(run, record) {
    run.sawRecord = true;
    if (record.sessionId) {
      if (!run.worker.attributes["tracefleet.session.id"]) {
        run.worker.attributes["tracefleet.session.id"] = record.sessionId;
      }
      if (!run.delegation.attributes["tracefleet.session.id"]) {
        run.delegation.attributes["tracefleet.session.id"] = record.sessionId;
      }
    }
    if (record.resource && !run.resource) run.resource = publicAttributes(record.resource);
    const applied = run.session.apply(record);
    for (const fresh of applied.opened) {
      if (!run.spans.includes(fresh)) run.spans.push(fresh);
    }
    if (applied.span && !run.spans.includes(applied.span)) run.spans.push(applied.span);
    for (const span of [run.root, run.delegation, run.worker, applied.span, ...applied.opened]) {
      remember(run, span);
    }
    const llms = run.spans.filter((span) => span.kind === "llm");
    for (const llm of llms) {
      enclose(llm, run.spans.filter((span) => span.parentSpanId === llm.spanId));
    }
    enclose(run.worker, run.spans.filter((span) => span.parentSpanId === run.worker.spanId));
    considerTime(run.root, run.worker.startTimeUnixNano);
    considerTime(run.root, run.worker.endTimeUnixNano);
    considerTime(run.delegation, run.worker.startTimeUnixNano);
    considerTime(run.delegation, run.worker.endTimeUnixNano);
    markClosed(applied.span);
    for (const fresh of applied.opened) markClosed(fresh);
    const now = Date.now();
    degrade.progress(applied.span, run.id, now);
    for (const fresh of applied.opened) {
      degrade.progress(fresh, run.id, now);
      maybeInject(run, fresh, now);
    }
    const recordSignal = signalFromRecord(record);
    if (recordSignal) {
      degrade.noteSignal({
        provider: providerOf(applied.span.attributes),
        signal: recordSignal,
        runId: run.id,
        spanId: applied.span.spanId,
        traceId: applied.span.traceId,
        now,
      });
    }
    if (applied.span.status?.code === "error") degrade.finish(applied.span, run.id, now);
    syncDegrade(run, now);
    const folded = [
      ...foldIntoParents(run, applied.span),
      ...applied.opened.flatMap((span) => foldIntoParents(run, span)),
    ];
    publish(run, [run.root, run.delegation, run.worker, ...applied.opened, applied.span, ...folded]);
    persist(run);
    const line = transcript(record);
    if (line) emitOutput(run, line);
  }

  async function consume(run, queue) {
    try {
      while (!run.cancelled) {
        const record = await queue.next();
        if (!record) break;
        if (record.bad) return "bad worker record";
        note(run, record);
        await yieldNow();
      }
      return null;
    } catch {
      return "run failed";
    }
  }

  function trackedConsume(run, queue) {
    return consume(run, queue).then((failure) => {
      if (failure) cancel(run);
      return failure;
    });
  }

  function cancel(run) {
    if (run.cancelled) return;
    run.cancelled = true;
    run.abort.abort();
    const child = run.child;
    if (child && child.exitCode == null && !child.signalCode) {
      signalGroup(child, "SIGTERM");
      const timer = setTimeout(() => {
        if (child.exitCode == null && !child.signalCode) signalGroup(child, "SIGKILL");
      }, 400);
      child.once("close", () => clearTimeout(timer));
    }
    run.queue?.close();
  }

  function arm(run, child) {
    run.child = child;
    children.add(child);
    child.once("close", () => children.delete(child));
    child.on("error", () => {});
  }

  function finalizeTree(run) {
    if (run.session && !run.sessionFinished) {
      run.session.finish();
      run.sessionFinished = true;
    }
    if (run.worker?.startTimeUnixNano != null) {
      run.root.startTimeUnixNano = run.worker.startTimeUnixNano;
      run.root.endTimeUnixNano = run.worker.endTimeUnixNano;
      run.delegation.startTimeUnixNano = run.worker.startTimeUnixNano;
      run.delegation.endTimeUnixNano = run.worker.endTimeUnixNano;
    }
    if (run.resource) {
      for (const span of run.spans) span.resource = run.resource;
    }
    const spans = trackedSpans(run);
    applyProvenance(spans);
    applyWorktreeStamp(spans, readWorktree(run.worktree));
  }

  async function finish(run, status, message) {
    if (run.finished) return;
    run.finished = true;
    run.status = status;
    try {
      finalizeTree(run);
      syncDegrade(run, Date.now());
      if (run.exporter && !run.exported) {
        run.exported = true;
        const finals = trackedSpans(run);
        for (const span of finals) settleSpanStatus(span, status, message);
        for (const span of finals) spillSpan(run, span);
        const rows = run.exporter.reconcile(finals);
        run.exporter.postRows(rows);
        const resident = [...run.spans];
        publish(run, resident);
        await run.exporter.flush();
        refreshIncidents(run);
      } else {
        publish(run, run.spans);
      }
    } catch {
      run.status = status === "done" ? "error" : status;
      publish(run, run.spans);
    }
    emit(runEvent(run));
    persist(run);
  }

  async function driveFixture(run) {
    run.worktree = run.dir;
    const queue = createQueue();
    run.queue = queue;
    const childEnv = traceEnv(run.delegation, env);
    if (gapMs == null) delete childEnv.TRACEFLEET_FIXTURE_GAP_MS;
    else childEnv.TRACEFLEET_FIXTURE_GAP_MS = String(gapMs);
    const child = spawn(process.execPath, [options.fixtureWorker || fixtureWorker], {
      env: childEnv,
      cwd: run.dir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    arm(run, child);
    const consuming = trackedConsume(run, queue);
    const reader = createInterface({ input: child.stdout });
    const readerDone = new Promise((resolve) => reader.once("close", resolve));
    reader.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        queue.push(JSON.parse(trimmed));
      } catch {
        queue.push({ bad: true });
      }
    });
    child.stderr.on("data", (chunk) => emitOutput(run, chunk.toString("utf8")));
    const exitCode = await childClosed(child);
    await readerDone;
    queue.close();
    const failure = await consuming;
    if (failure) return { error: failure };
    if (run.cancelled) return { cancelled: true };
    if (exitCode !== 0) return { error: `fixture worker exited ${exitCode ?? "error"}` };
    return {};
  }

  async function driveGrok(run) {
    const queue = createQueue();
    run.queue = queue;
    const childEnv = traceEnv(run.delegation, env);
    childEnv.GROK_EXTERNAL_OTEL = "1";
    childEnv.OTEL_LOGS_EXPORTER = "otlp";
    childEnv.OTEL_METRICS_EXPORTER = "otlp";
    childEnv.OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf";
    childEnv.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${logs.address().port}`;
    const ws = join(run.dir, "ws");
    mkdirSync(ws, { recursive: true });
    run.worktree = ws;
    grokSink = (records) => {
      if (run.cancelled) return;
      for (const record of records) queue.push(record);
    };
    const child = spawn("grok", [
      "--always-approve",
      "--output-format",
      "json",
      "--cwd",
      ws,
      "-p",
      run.prompt,
    ], {
      env: childEnv,
      cwd: run.dir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    arm(run, child);
    const consuming = trackedConsume(run, queue);
    child.stdout.on("data", (chunk) => emitOutput(run, chunk.toString("utf8")));
    child.stderr.on("data", (chunk) => emitOutput(run, chunk.toString("utf8")));
    let exitCode = null;
    try {
      exitCode = await childClosed(child);
      if (!run.cancelled && exitCode === 0) {
        await Promise.race([
          delay(1500),
          new Promise((resolve) => run.abort.signal.addEventListener("abort", resolve, { once: true })),
        ]);
      }
    } finally {
      grokSink = null;
      queue.close();
    }
    const failure = await consuming;
    if (failure) return { error: failure };
    if (run.cancelled) return { cancelled: true };
    if (exitCode !== 0) return { error: exitCode == null ? "grok failed to start" : `grok exited ${exitCode}` };
    if (!run.sawRecord) return { error: "grok produced no log records" };
    return {};
  }

  function createRun(parsed) {
    const ids = randomIds();
    const preference = parsed.preference;
    const root = openSpan({
      kind: "agent",
      spec: { agentName: "chief-of-staff" },
      ids,
      attributes: {
        "tracefleet.delegated_to": "worker",
        "tracefleet.provider": parsed.provider,
        ...preferredSpanAttributes(preference),
      },
    });
    const delegation = openSpan({
      parent: root,
      kind: "subagent",
      spec: { agentName: "worker" },
      ids,
      attributes: { "tracefleet.delegated_by": "chief-of-staff" },
      traceState: "tracefleet=delegator:chief-of-staff",
    });
    const opened = openWorkerSpan({ ids, parentEnv: traceEnv(delegation, {}) });
    return {
      id: randomBytes(8).toString("hex"),
      prompt: parsed.prompt,
      backend: parsed.backend,
      status: "running",
      cancelled: false,
      abort: new AbortController(),
      root,
      delegation,
      worker: opened.agent,
      traceId: root.traceId,
      spans: [root, delegation, opened.agent],
      labels: new Map([
        [root.spanId, root.name],
        [delegation.spanId, delegation.name],
        [opened.agent.spanId, opened.agent.name],
      ]),
      spilled: 0,
      boundaryMs: null,
      session: createGrokSession(opened.agent, opened.ids),
      output: "",
      sawRecord: false,
      child: null,
      queue: null,
    };
  }

  function prepare(run) {
    run.dir = assertOutsideRepo(join(stateDir, "live", run.id));
    mkdirSync(run.dir, { recursive: true });
    run.exporter = createExporter({
      jsonlPath: join(run.dir, "spans.jsonl"),
      otlpEndpoint: exportEndpoint,
      otlpTimeoutMs: 1000,
    });
  }

  async function execute(run) {
    try {
      if (shuttingDown) {
        await finish(run, "cancelled", "cancelled");
        return;
      }
      prepare(run);
      emit(runEvent(run));
      publish(run, run.spans);
      emitOutput(run, `${run.prompt}\n`);
      const outcome = run.backend === "fixture" ? await driveFixture(run) : await driveGrok(run);
      if (outcome.error) await finish(run, "error", outcome.error);
      else if (run.cancelled || outcome.cancelled) await finish(run, "cancelled", "cancelled");
      else await finish(run, "done");
    } catch {
      await finish(run, run.cancelled ? "cancelled" : "error", run.cancelled ? "cancelled" : "run failed");
    } finally {
      if (active === run) active = null;
    }
  }

  function parseRun(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw httpError(400, "json object required");
    const prompt = typeof value.prompt === "string" ? value.prompt.trim() : "";
    if (!prompt) throw httpError(400, "prompt required");
    if (prompt.length > 8000) throw httpError(400, "prompt too long");
    let runCaller = callerBackend;
    if (value.backend != null && value.backend !== "") {
      if (value.backend !== "grok" && value.backend !== "fixture") throw httpError(400, "backend must be grok or fixture");
      runCaller = value.backend;
    }
    const selected = selectLiveDelegation({
      explicitBackend: runCaller,
      env,
      now: clock(),
      grokAvailable,
    });
    return {
      prompt,
      backend: selected.backend,
      preference: selected.preference,
      provider: selected.choice.provider,
    };
  }

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  const logs = http.createServer(async (req, res) => {
    try {
      const body = await readLimited(req, LOG_LIMIT);
      if (req.url === "/v1/logs" && grokSink) {
        let records = [];
        try {
          records = decodeExportLogs(body);
        } catch {
          records = [];
        }
        records.sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
        grokSink(records);
      }
      const type = req.headers["content-type"] || "application/json";
      res.writeHead(200, { "content-type": String(type) });
      res.end(String(type).includes("json") ? "{}" : "");
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });

  const web = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-cache",
          "content-length": livePage.length,
          "x-content-type-options": "nosniff",
        });
        res.end(livePage);
        return;
      }
      if (req.method === "GET" && url.pathname === "/accessibility.mjs") {
        res.writeHead(200, {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-cache",
          "content-length": accessibilityModule.length,
          "x-content-type-options": "nosniff",
        });
        res.end(accessibilityModule);
        return;
      }
      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, {
          address: web.address()?.address || "127.0.0.1",
          port: web.address()?.port,
          logPort: logs.address()?.port,
          backend,
          grokOnPath: grokAvailable,
          workers: [...children].filter((child) => child.pid && child.exitCode == null && !child.signalCode).map((child) => child.pid),
        });
        return;
      }
      if (req.method === "GET" && url.pathname === "/events") {
        req.socket.setTimeout(0);
        req.socket.setNoDelay(true);
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        res.write(": ok\n\n");
        clients.add(res);
        res.write(frame({
          type: "hello",
          backend,
          grokOnPath: grokAvailable,
          address: "127.0.0.1",
          port: web.address().port,
          logPort: logs.address().port,
          export: Boolean(exportEndpoint),
        }));
        res.write(frame({
          type: "snapshot",
          runs: runs.map((run) => ({
            ...runEvent(run),
            output: run.output,
            spans: run.spans.map((span) => spanView(span, run)),
            bounds: run.spilled ? { boundaryMs: run.boundaryMs, spilled: run.spilled } : null,
          })),
        }));
        const beat = setInterval(() => {
          try {
            res.write(": ping\n\n");
          } catch {
            clearInterval(beat);
          }
        }, 15000);
        beat.unref();
        res.on("close", () => {
          clearInterval(beat);
          clients.delete(res);
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/runs") {
        const text = (await readLimited(req, 65536)).toString("utf8");
        let parsed;
        try {
          parsed = parseRun(text ? JSON.parse(text) : {});
        } catch (error) {
          if (error instanceof SyntaxError) throw httpError(400, "invalid json");
          throw error;
        }
        if (shuttingDown || active) {
          sendJson(res, shuttingDown ? 503 : 409, { error: shuttingDown ? "shutting down" : "a run is already in progress" });
          return;
        }
        const run = createRun(parsed);
        runs.push(run);
        active = run;
        run.done = execute(run);
        sendJson(res, 202, { runId: run.id, traceId: run.traceId, backend: run.backend });
        return;
      }
      if (req.url.includes("..") || req.url.includes("\\")) {
        sendJson(res, 404, { error: "not found" });
        return;
      }
      const spanMatch = /^\/runs\/([0-9a-f]{16})\/spans$/.exec(url.pathname);
      if (req.method === "GET" && spanMatch) {
        const run = runs.find((item) => item.id === spanMatch[1]);
        if (!run) {
          sendJson(res, 404, { error: "not found" });
          return;
        }
        const from = queryWhole(url.searchParams.get("from"), Number.MAX_SAFE_INTEGER);
        const to = queryWhole(url.searchParams.get("to"), Number.MAX_SAFE_INTEGER);
        const offset = queryWhole(url.searchParams.get("offset"), Number.MAX_SAFE_INTEGER) ?? 0;
        const limit = queryWhole(url.searchParams.get("limit"), 1000) ?? 100;
        persist(run);
        sendJson(res, 200, pageSpans(storedRows(run), { from, to, offset, limit }));
        return;
      }
      const incidentMatch = /^\/runs\/([0-9a-f]{16})\/incidents\/([0-9a-f]{16})$/.exec(url.pathname);
      if (req.method === "GET" && incidentMatch) {
        const saved = incidents.get(`${incidentMatch[1]}/${incidentMatch[2]}`);
        if (!saved || saved.runId !== incidentMatch[1] || saved.id !== incidentMatch[2]) {
          sendJson(res, 404, { error: "not found" });
          return;
        }
        const payload = readFileSync(saved.file);
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-length": payload.length,
          "content-disposition": `attachment; filename="${saved.id}.json"`,
        });
        res.end(payload);
        return;
      }
      sendJson(res, 404, { error: "not found" });
    } catch (error) {
      const status = error.status === 400 || error.status === 409 || error.status === 503 ? error.status : 500;
      const text = status === 400 ? "bad request" : status === 409 ? "a run is already in progress" : status === 503 ? "shutting down" : "request failed";
      if (!res.headersSent) sendJson(res, status, { error: text });
    }
  });
  web.requestTimeout = 0;
  web.timeout = 0;
  logs.requestTimeout = 0;
  logs.timeout = 0;

  try {
    await listen(logs, logRequest, false);
    await listen(web, livePort, true);
  } catch (error) {
    await closeServer(logs);
    await closeServer(web);
    throw error;
  }

  const degradeTimer = setInterval(() => {
    const now = Date.now();
    for (const run of runs) {
      if (run.status === "running") syncDegrade(run, now);
    }
  }, 1000);
  degradeTimer.unref();
  const boundsTimer = setInterval(() => {
    for (const run of runs) persist(run);
  }, boundsIntervalMs);
  boundsTimer.unref();

  let shutting = null;
  async function shutdown() {
    if (shutting) return shutting;
    shutting = (async () => {
      clearInterval(degradeTimer);
      clearInterval(boundsTimer);
      shuttingDown = true;
      for (const run of runs) spillOpen(run);
      for (const run of runs) {
        if (run.status === "running") cancel(run);
      }
      await Promise.all(runs.filter((run) => run.done).map((run) => run.done.catch(() => {})));
      for (const run of runs) {
        if (run.status === "running") cancel(run);
      }
      await Promise.all(runs.filter((run) => run.done).map((run) => run.done.catch(() => {})));
      for (const child of [...children]) signalGroup(child, "SIGKILL");
      for (const res of clients) {
        try {
          res.end();
        } catch {
          continue;
        }
      }
      clients.clear();
      await closeServer(web);
      await closeServer(logs);
    })();
    return shutting;
  }

  return {
    port: web.address().port,
    logPort: logs.address().port,
    address: web.address().address,
    backend,
    url: `http://127.0.0.1:${web.address().port}/`,
    shutdown,
  };
}
