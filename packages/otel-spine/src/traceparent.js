import { spawn } from "node:child_process";

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const DELEGATOR = /(?:^|,)tracefleet=delegator:([a-z0-9-]+)/;
const TRACEFLEET_MEMBER = /(?:^|,)tracefleet=([^,]*)/;
const WORKER_ORDINAL = /(?:^|;)worker:([0-9.]+)/;
const SPAN_ID_BLOCK = 4096;

let spawnOrdinal = 0;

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

export function spanStartFromTracestate(traceState) {
  if (typeof traceState !== "string") return 1;
  const member = TRACEFLEET_MEMBER.exec(traceState);
  if (!member) return 1;
  const worker = WORKER_ORDINAL.exec(member[1]);
  if (!worker) return 1;
  const parts = worker[1].split(".");
  let start = 1;
  let stride = SPAN_ID_BLOCK;
  for (const part of parts) {
    if (!/^[1-9]\d*$/.test(part)) return 1;
    const ordinal = Number(part);
    if (!Number.isSafeInteger(ordinal) || stride > Number.MAX_SAFE_INTEGER / ordinal) return 1;
    const add = ordinal * stride;
    if (start > Number.MAX_SAFE_INTEGER - add) return 1;
    start += add;
    if (stride > Number.MAX_SAFE_INTEGER / SPAN_ID_BLOCK) break;
    stride *= SPAN_ID_BLOCK;
  }
  return start;
}

function inheritedWorkerPath(traceState) {
  const member = TRACEFLEET_MEMBER.exec(typeof traceState === "string" ? traceState : "");
  const worker = WORKER_ORDINAL.exec(member?.[1] ?? "");
  return worker?.[1] ?? "";
}

function withWorkerOrdinal(traceState, ordinal) {
  const member = TRACEFLEET_MEMBER.exec(typeof traceState === "string" ? traceState : "");
  const body = (member?.[1] ?? "").replace(/(?:^|;)worker:[0-9.]+/g, "").replace(/^;+|;+$/g, "");
  const inherited = inheritedWorkerPath(traceState);
  const path = inherited ? `${inherited}.${ordinal}` : String(ordinal);
  const value = body ? `${body};worker:${path}` : `worker:${path}`;
  return `tracefleet=${value}`;
}

export function traceEnv(span, base = {}) {
  const env = {
    ...base,
    TRACEPARENT: formatTraceparent(span),
  };
  if (typeof span.traceState === "string" && span.traceState.length > 0) env.TRACESTATE = span.traceState;
  else delete env.TRACESTATE;
  return env;
}

export function spawnWithTrace(span, command, args = [], options = {}) {
  spawnOrdinal += 1;
  const traced = { ...span, traceState: withWorkerOrdinal(span.traceState, spawnOrdinal) };
  const base = options.env ?? process.env;
  return spawn(command, args, {
    ...options,
    env: traceEnv(traced, base),
  });
}
