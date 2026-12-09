export const DEGRADE_WINDOW_MS = 60_000;
export const DEGRADE_ERROR_BURST = 3;
export const DEGRADE_TIMEOUT_MIN = 2;
export const DEGRADE_STALL_MS = 15_000;
export const DEGRADE_LINK_PAD_MS = 5_000;

const KNOWN = [
  ["anthropic", ["anthropic", "claude"]],
  ["openai", ["openai", "codex"]],
  ["xai", ["xai", "grok"]],
  ["google", ["google", "gemini"]],
];

export function degradeConfig(env = {}) {
  return {
    windowMs: positive(env.TRACEFLEET_DEGRADE_WINDOW_MS, DEGRADE_WINDOW_MS),
    errorBurst: positive(env.TRACEFLEET_DEGRADE_ERROR_BURST, DEGRADE_ERROR_BURST),
    timeoutMin: positive(env.TRACEFLEET_DEGRADE_TIMEOUT_MIN, DEGRADE_TIMEOUT_MIN),
    stallMs: positive(env.TRACEFLEET_DEGRADE_STALL_MS, DEGRADE_STALL_MS),
    padMs: positive(env.TRACEFLEET_DEGRADE_LINK_PAD_MS, DEGRADE_LINK_PAD_MS),
  };
}

function positive(value, fallback) {
  if (value == null || value === "") return fallback;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return fallback;
  const number = Number(text);
  return number > 0 ? number : fallback;
}

export function canonicalProvider(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return null;
  for (const [id, names] of KNOWN) {
    if (names.some((name) => text === name || text.startsWith(`${name}-`) || text.startsWith(`${name}/`) || text.includes(name))) {
      return id;
    }
  }
  const safe = text.replace(/[^a-z0-9._-]/g, "").slice(0, 32);
  return safe || null;
}

export function knownProviderFromModel(model) {
  const id = canonicalProvider(model);
  if (id === "anthropic" || id === "openai" || id === "xai" || id === "google") return id;
  return null;
}

export function providerOf(attributes = {}) {
  return canonicalProvider(attributes["gen_ai.provider.name"])
    || canonicalProvider(attributes["gen_ai.system"])
    || knownProviderFromModel(attributes["gen_ai.request.model"])
    || "unknown";
}

function httpStatus(attributes = {}) {
  const raw = attributes["http.response.status_code"] ?? attributes["http.status_code"];
  const number = Number(raw);
  return Number.isInteger(number) ? number : null;
}

export function signalOf(span) {
  if (!span) return null;
  const attributes = span.attributes || {};
  const message = String(span.status?.message || attributes["error.message"] || "");
  const errorType = String(attributes["error.type"] || "");
  if (span.kind === "tool") {
    if (span.status?.code === "error" || attributes.success === false) return "tool";
    return null;
  }
  if (span.kind !== "llm") return null;
  if (errorType === "timeout" || /timeout/i.test(message)) return "timeout";
  if (errorType === "connection_reset" || /econnreset|connection reset/i.test(message)) return "upstream";
  const http = httpStatus(attributes);
  if (http === 429 || (http >= 500 && http <= 599)) return "upstream";
  if (http >= 400 && http < 500) return "local";
  if (errorType === "internal") return "local";
  if (span.status?.code === "error") return "upstream";
  return null;
}

export function signalFromRecord(record) {
  if (!record) return null;
  const attributes = record.attributes || {};
  if (record.eventName === "grok_code.tool_result" && attributes.success === false) return "tool";
  const errorType = String(attributes["error.type"] || "");
  if (errorType === "timeout") return "timeout";
  if (errorType === "connection_reset") return "upstream";
  if (errorType === "internal") return "local";
  const http = httpStatus(attributes);
  if (http === 429 || (http >= 500 && http <= 599)) return "upstream";
  if (http >= 400 && http < 500) return "local";
  return null;
}

function reason(classification, provider, kind, count, windowMs) {
  const label = classification === "provider" ? "likely provider degradation" : "likely local bug";
  return `${label}: ${provider} ${kind} ${count} in ${windowMs}ms`;
}

function pushFinding(out, config, row) {
  out.push({
    provider: row.provider,
    kind: row.kind,
    classification: row.classification,
    count: row.count,
    windowMs: config.windowMs,
    windowStart: row.start,
    windowEnd: row.end,
    spanIds: [...row.spanIds],
    traceIds: [...row.traceIds],
    runIds: [...row.runIds],
    reason: reason(row.classification, row.provider, row.kind, row.count, config.windowMs),
  });
}

export function degradationLink({ traceId, windowStart, windowEnd, padMs = DEGRADE_LINK_PAD_MS }) {
  const from = windowStart - padMs;
  const to = windowEnd + padMs;
  const url = new URL("http://127.0.0.1:3001/d/tracefleet-replay");
  url.searchParams.set("var-traceId", traceId);
  url.searchParams.set("from", String(from));
  url.searchParams.set("to", String(to));
  return url.toString();
}

export function createDegradeWatch(config = degradeConfig()) {
  const samples = [];
  const chats = new Map();

  function prune(now) {
    const cutoff = now - config.windowMs;
    while (samples.length && samples[0].t < cutoff) samples.shift();
  }

  function add(sample) {
    samples.push(sample);
    prune(sample.t);
  }

  return {
    config,
    progress(span, runId, now) {
      if (!span || span.kind !== "llm") return;
      const current = chats.get(span.spanId);
      chats.set(span.spanId, {
        provider: providerOf(span.attributes),
        runId,
        traceId: span.traceId,
        spanId: span.spanId,
        last: now,
        ...(current ? { opened: current.opened } : { opened: now }),
      });
    },
    closeChat(spanId) {
      chats.delete(spanId);
    },
    finish(span, runId, now) {
      const signal = signalOf(span);
      if (span?.kind === "llm" && signal !== "timeout" && signal !== "upstream" && signal !== "local") {
        chats.delete(span.spanId);
      }
      if (!signal) return;
      add({
        t: now,
        provider: providerOf(span.attributes),
        signal,
        runId,
        spanId: span.spanId,
        traceId: span.traceId,
      });
      if (span.kind === "llm") chats.delete(span.spanId);
    },
    noteSignal({ provider, signal, runId, spanId, traceId, now }) {
      add({
        t: now,
        provider: provider || "unknown",
        signal,
        runId,
        spanId,
        traceId,
      });
    },
    armStall(span, runId, now, ageMs) {
      chats.set(span.spanId, {
        provider: providerOf(span.attributes),
        runId,
        traceId: span.traceId,
        spanId: span.spanId,
        last: now - ageMs,
        opened: now - ageMs,
      });
    },
    findings(now) {
      prune(now);
      const out = [];
      const byProvider = new Map();
      for (const sample of samples) {
        const list = byProvider.get(sample.provider) || [];
        list.push(sample);
        byProvider.set(sample.provider, list);
      }
      for (const [provider, list] of byProvider) {
        const timeouts = list.filter((sample) => sample.signal === "timeout");
        const upstream = list.filter((sample) => sample.signal === "upstream");
        const local = list.filter((sample) => sample.signal === "local" || sample.signal === "tool");
        if (timeouts.length >= config.timeoutMin) {
          pushFinding(out, config, pack(provider, "timeout", "provider", timeouts, now));
        } else if (timeouts.length === 1) {
          pushFinding(out, config, pack(provider, "timeout", "local", timeouts, now));
        }
        const runs = new Set(upstream.map((sample) => sample.runId));
        if (upstream.length >= config.errorBurst || (upstream.length >= 2 && runs.size >= 2)) {
          pushFinding(out, config, pack(provider, "error_burst", "provider", upstream, now));
        } else if (upstream.length >= 1) {
          pushFinding(out, config, pack(provider, "error_burst", "local", upstream, now));
        }
        if (local.length >= 1) {
          pushFinding(out, config, pack(provider, "error_burst", "local", local, now));
        }
      }
      const stalled = new Map();
      for (const chat of chats.values()) {
        if (now - chat.last < config.stallMs) continue;
        const list = stalled.get(chat.provider) || [];
        list.push(chat);
        stalled.set(chat.provider, list);
      }
      for (const [provider, list] of stalled) {
        const runs = new Set(list.map((chat) => chat.runId));
        const classification = list.length >= 2 || runs.size >= 2 ? "provider" : "local";
        pushFinding(out, config, {
          provider,
          kind: "stall",
          classification,
          count: list.length,
          start: Math.min(...list.map((chat) => chat.last)),
          end: now,
          spanIds: new Set(list.map((chat) => chat.spanId)),
          traceIds: new Set(list.map((chat) => chat.traceId)),
          runIds: runs,
        });
      }
      return out;
    },
  };
}

function pack(provider, kind, classification, samples, now) {
  return {
    provider,
    kind,
    classification,
    count: samples.length,
    start: Math.min(...samples.map((sample) => sample.t)),
    end: now,
    spanIds: new Set(samples.map((sample) => sample.spanId).filter(Boolean)),
    traceIds: new Set(samples.map((sample) => sample.traceId).filter(Boolean)),
    runIds: new Set(samples.map((sample) => sample.runId).filter(Boolean)),
  };
}

export function degradeScenario(value) {
  if (value === "timeout" || value === "error_burst" || value === "stall" || value === "local") return value;
  return null;
}
