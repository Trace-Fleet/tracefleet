#!/usr/bin/env node
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { attachGrok } from "./attach.js";
import { decodeExportLogs } from "./decode-logs.js";
import { configuredOtlpEndpoint, createExporter } from "./export.js";
import { publicAttributes } from "./identity.js";
import { applyProvenance } from "./provenance.js";
import { createIds, formatChain, formatTree, openSpan } from "./spans.js";
import { chooseDelegation, preferredSpanAttributes, readPreferredProvider } from "./preferred-provider.js";
import { applyWorktreeStamp, readWorktree } from "./stamp.js";
import { delegatorFromTracestate, parentFromEnv, spanStartFromTracestate, traceEnv } from "./traceparent.js";

const FIXTURE_FILES = ["003_v__logs.bin", "005_v__logs.bin"];

export function defaultFixtureDir() {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "test", "fixtures", "grok-1.0.106");
}

export function loadFixture(dir) {
  const records = [];
  for (const name of FIXTURE_FILES) {
    records.push(...decodeExportLogs(readFileSync(join(dir, name))));
  }
  return records;
}

export function rebaseRecordTimes(records, originUnixNano) {
  if (typeof originUnixNano !== "string" || !/^\d+$/.test(originUnixNano)) {
    throw new Error("origin must be unix nanoseconds");
  }
  const list = Array.isArray(records) ? records : [];
  let anchor = null;
  for (const record of list) {
    if (record?.timeUnixNano == null || record.timeUnixNano === "") continue;
    const time = BigInt(record.timeUnixNano);
    if (anchor == null || time < anchor) anchor = time;
  }
  if (anchor == null) return list.map((record) => ({ ...record }));
  const origin = BigInt(originUnixNano);
  return list.map((record) => {
    if (record?.timeUnixNano == null || record.timeUnixNano === "") return { ...record };
    const shifted = origin + (BigInt(record.timeUnixNano) - anchor);
    return { ...record, timeUnixNano: shifted.toString() };
  });
}

function sessionIdOf(records) {
  for (const record of records) {
    if (typeof record.sessionId === "string" && record.sessionId) return record.sessionId;
  }
  return null;
}

export function openWorkerSpan({ ids, parentEnv = {}, sessionId = null } = {}) {
  const parent = parentFromEnv(parentEnv);
  const factory = ids ?? createIds(parent ? spanStartFromTracestate(parent.traceState) : 1);
  const delegatedBy = parent ? delegatorFromTracestate(parent.traceState) : null;
  const agent = openSpan({
    parent,
    kind: "agent",
    spec: { agentName: "worker" },
    ids: factory,
    attributes: {
      ...(sessionId ? { "tracefleet.session.id": sessionId } : {}),
      ...(delegatedBy ? { "tracefleet.delegated_by": delegatedBy } : {}),
    },
  });
  return { agent, ids: factory, parent };
}

export function runWorker(records, { ids, parentEnv = {}, eventTarget } = {}) {
  const list = Array.isArray(records) ? records : [];
  const opened = openWorkerSpan({ ids, parentEnv, sessionId: sessionIdOf(list) });
  const attached = attachGrok(opened.agent, list, opened.ids, eventTarget);
  const spans = [opened.agent, ...attached.llmSpans, ...attached.toolSpans];
  applyProvenance(spans);
  return {
    agent: opened.agent,
    llmSpans: attached.llmSpans,
    toolSpans: attached.toolSpans,
    spans,
  };
}

export function replayRecords(records, {
  ids = createIds(),
  exporter = null,
  eventTarget,
  originUnixNano = null,
  cwd = process.cwd(),
  env = process.env,
  now = Date.now(),
  provider = null,
} = {}) {
  const source = Array.isArray(records) ? records : [];
  const origin = originUnixNano ?? (BigInt(Date.now()) * 1000000n).toString();
  const list = rebaseRecordTimes(source, origin);
  const sessionId = sessionIdOf(list);
  const preference = readPreferredProvider(env, { now });
  const chosen = chooseDelegation({ explicit: provider, preference, fallback: "xai" });
  const root = openSpan({
    kind: "agent",
    spec: { agentName: "chief-of-staff" },
    ids,
    attributes: {
      "tracefleet.delegated_to": "worker",
      "tracefleet.provider": chosen.provider,
      ...preferredSpanAttributes(preference),
    },
  });
  const delegation = openSpan({
    parent: root,
    kind: "subagent",
    spec: { agentName: "worker" },
    ids,
    attributes: {
      "tracefleet.delegated_by": "chief-of-staff",
      ...(sessionId ? { "tracefleet.session.id": sessionId } : {}),
    },
    traceState: "tracefleet=delegator:chief-of-staff",
  });
  const parentEnv = traceEnv(delegation, {});
  const worker = runWorker(list, { ids, parentEnv, eventTarget });
  root.startTimeUnixNano = worker.agent.startTimeUnixNano;
  root.endTimeUnixNano = worker.agent.endTimeUnixNano;
  delegation.startTimeUnixNano = worker.agent.startTimeUnixNano;
  delegation.endTimeUnixNano = worker.agent.endTimeUnixNano;
  const resource = publicAttributes(list.find((record) => record.resource)?.resource ?? {});
  const spans = [root, delegation, ...worker.spans];
  applyProvenance(spans);
  for (const span of spans) span.resource = resource;
  applyWorktreeStamp(spans, readWorktree(cwd));
  if (exporter) {
    for (const span of spans) exporter.exportSpan(span);
  }
  return { spans, root, delegation, worker, env: parentEnv, provider: chosen.provider };
}

export function freshJsonlPath() {
  return join(mkdtempSync(join(tmpdir(), "tracefleet-replay-")), "spans.jsonl");
}

export async function replayDemo({
  fixtureDir = defaultFixtureDir(),
  jsonlPath = freshJsonlPath(),
  otlpEndpoint = null,
  otlpTimeoutMs = 200,
} = {}) {
  const records = loadFixture(fixtureDir);
  const exporter = createExporter({ jsonlPath, otlpEndpoint, otlpTimeoutMs });
  const result = replayRecords(records, { exporter });
  await exporter.flush();
  return { ...result, jsonlPath };
}

export function formatReplay(spans) {
  const traceId = spans[0]?.traceId ?? "";
  return `${formatChain(spans)}\ntrace=${traceId}\n${formatTree(spans)}`;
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
  const jsonlPath = freshJsonlPath();
  const result = await replayDemo({
    jsonlPath,
    otlpEndpoint: configuredOtlpEndpoint(),
  });
  console.log(formatReplay(result.spans));
  console.log(`jsonl=${jsonlPath}`);
}

if (isDirectRun()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
