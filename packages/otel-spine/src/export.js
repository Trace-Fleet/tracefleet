import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { publicAttributes } from "./identity.js";

function otlpValue(value) {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number" && Number.isFinite(value)) {
    if (Number.isInteger(value)) return { intValue: String(value) };
    return { doubleValue: value };
  }
  return { stringValue: String(value) };
}

function otlpAttributes(attributes) {
  return Object.entries(publicAttributes(attributes)).map(([key, value]) => ({
    key,
    value: otlpValue(value),
  }));
}

export function serializeSpan(span) {
  const resource = publicAttributes(span.resource);
  const row = {
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    name: span.name,
    kind: span.kind,
    attributes: publicAttributes(span.attributes),
    events: (span.events ?? []).map((event) => ({
      name: event.name,
      sequence: event.sequence,
      timeUnixNano: event.timeUnixNano,
      attributes: publicAttributes(event.attributes),
    })),
    links: serializeLinks(span.links),
    startTimeUnixNano: span.startTimeUnixNano ?? "0",
    endTimeUnixNano: span.endTimeUnixNano ?? span.startTimeUnixNano ?? "0",
  };
  if (Object.keys(resource).length > 0) row.resource = resource;
  const status = otlpStatus(span.status);
  if (status) row.status = { code: span.status.code, ...(status.message ? { message: status.message } : {}) };
  return row;
}

function serializeLinks(links) {
  return (Array.isArray(links) ? links : []).map((link) => ({
    traceId: link.traceId,
    spanId: link.spanId,
    attributes: publicAttributes(link.attributes),
  }));
}

function otlpStatus(status) {
  if (!status || (status.code !== "ok" && status.code !== "error")) return null;
  return {
    code: status.code === "error" ? 2 : 1,
    message: typeof status.message === "string" ? status.message : "",
  };
}

function otlpPayload(span) {
  const row = serializeSpan(span);
  const status = otlpStatus(span.status);
  return {
    resourceSpans: [
      {
        resource: { attributes: otlpAttributes(row.resource ?? {}) },
        scopeSpans: [
          {
            scope: { name: "tracefleet.otel-spine" },
            spans: [
              {
                traceId: row.traceId,
                spanId: row.spanId,
                ...(row.parentSpanId ? { parentSpanId: row.parentSpanId } : {}),
                name: row.name,
                kind: 1,
                startTimeUnixNano: row.startTimeUnixNano,
                endTimeUnixNano: row.endTimeUnixNano,
                attributes: otlpAttributes(row.attributes),
                events: row.events.map((event) => ({
                  timeUnixNano: event.timeUnixNano ?? row.startTimeUnixNano,
                  name: event.name,
                  attributes: otlpAttributes(event.attributes),
                })),
                links: (row.links ?? []).map((link) => ({
                  traceId: link.traceId,
                  spanId: link.spanId,
                  attributes: otlpAttributes(link.attributes),
                })),
                ...(status ? { status } : {}),
              },
            ],
          },
        ],
      },
    ],
  };
}

function tracesUrl(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.pathname === "/" || url.pathname === "") url.pathname = "/v1/traces";
  return url;
}

async function postOtlp(endpoint, body, timeoutMs) {
  const url = tracesUrl(endpoint);
  if (!url) return;
  try {
    await fetch(url, { // nosemgrep: agentguard.js-ssrf-fetch -- the operator sets the endpoint; span data cannot
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return;
  }
}

export function configuredOtlpEndpoint(env = process.env) {
  const value = env.TRACEFLEET_OTLP_ENDPOINT;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function latestSpanRows(text) {
  const order = [];
  const byId = new Map();
  for (const line of String(text || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row;
    try {
      row = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!row || typeof row.spanId !== "string" || row.spanId.length === 0) continue;
    if (!byId.has(row.spanId)) order.push(row.spanId);
    byId.set(row.spanId, row);
  }
  return order.map((id) => byId.get(id));
}

export function createExporter({ jsonlPath, otlpEndpoint = null, otlpTimeoutMs = 200 } = {}) {
  mkdirSync(dirname(jsonlPath), { recursive: true });
  writeFileSync(jsonlPath, "", { flag: "wx", mode: 0o600 });
  const endpoint = typeof otlpEndpoint === "string" && otlpEndpoint.trim() ? otlpEndpoint.trim() : null;
  const pending = [];
  const spilled = new Map();

  function postSpan(span) {
    if (!endpoint) return;
    const task = postOtlp(endpoint, JSON.stringify(otlpPayload(span)), otlpTimeoutMs).catch(() => {});
    pending.push(task);
  }

  function exportSpan(span) {
    appendFileSync(jsonlPath, `${JSON.stringify(serializeSpan(span))}\n`);
    postSpan(span);
  }

  function spill(span) {
    const line = JSON.stringify(serializeSpan(span));
    if (spilled.get(span.spanId) === line) return;
    spilled.set(span.spanId, line);
    appendFileSync(jsonlPath, `${line}\n`);
  }

  function forget(spanId) {
    spilled.delete(spanId);
  }

  function reconcile(spans) {
    const existing = latestSpanRows(readFileSync(jsonlPath, "utf8"));
    const byId = new Map(existing.map((row) => [row.spanId, row]));
    const order = existing.map((row) => row.spanId);
    const lines = new Map();
    for (const span of spans) {
      const row = serializeSpan(span);
      if (!byId.has(row.spanId)) order.push(row.spanId);
      byId.set(row.spanId, row);
      lines.set(row.spanId, JSON.stringify(row));
    }
    const body = order.map((id) => JSON.stringify(byId.get(id)));
    writeFileSync(jsonlPath, body.length ? `${body.join("\n")}\n` : "", { mode: 0o600 });
    for (const id of [...spilled.keys()]) {
      if (!lines.has(id)) spilled.delete(id);
    }
    for (const [id, line] of lines) spilled.set(id, line);
    return order.map((id) => byId.get(id));
  }

  function postRows(rows) {
    for (const row of rows) postSpan(row);
  }

  async function flush() {
    const tasks = pending.splice(0, pending.length);
    await Promise.all(tasks.map((task) => {
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(resolve, otlpTimeoutMs + 50);
      });
      return Promise.race([task, timeout]).finally(() => clearTimeout(timer));
    }));
  }

  return { exportSpan, spill, forget, reconcile, postRows, flush, jsonlPath, otlpEndpoint: endpoint };
}
