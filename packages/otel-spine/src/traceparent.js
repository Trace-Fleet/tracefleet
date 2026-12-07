import { spawn } from "node:child_process";

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const DELEGATOR = /(?:^|,)tracefleet=delegator:([a-z0-9-]+)/;

export function parseTraceparent(header) {
  if (typeof header !== "string") return null;
  const match = TRACEPARENT.exec(header.trim().toLowerCase());
  if (!match) return null;
  const traceId = match[1];
  const spanId = match[2];
  if (/^0+$/.test(traceId) || /^0+$/.test(spanId)) return null;
  return { traceId, spanId, flags: match[3] };
}

export function formatTraceparent(span) {
  const flags = typeof span.flags === "string" && /^[0-9a-f]{2}$/.test(span.flags) ? span.flags : "01";
  return `00-${span.traceId}-${span.spanId}-${flags}`;
}

export function delegatorFromTracestate(traceState) {
  if (typeof traceState !== "string" || traceState.length === 0 || traceState.length > 512) return null;
  const match = DELEGATOR.exec(traceState);
  return match ? match[1] : null;
}

export function parentFromEnv(env = {}) {
  const parsed = parseTraceparent(env.TRACEPARENT);
  if (!parsed) return null;
  const traceState = typeof env.TRACESTATE === "string" && env.TRACESTATE.length > 0 ? env.TRACESTATE : null;
  return { traceId: parsed.traceId, spanId: parsed.spanId, traceState };
}

export function traceEnv(span, base = {}) {
  return {
    ...base,
    TRACEPARENT: formatTraceparent(span),
    ...(span.traceState ? { TRACESTATE: span.traceState } : {}),
  };
}

export function spawnWithTrace(span, command, args = [], options = {}) {
  const base = options.env ?? process.env;
  return spawn(command, args, {
    ...options,
    env: traceEnv(span, base),
  });
}
