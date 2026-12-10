import { knownProviderFromModel } from "./degrade.js";
import { recordedAttributes } from "./provenance.js";
import { considerTime, enclose, openSpan } from "./spans.js";

const SPAN_ID = /^[0-9a-f]{16}$/;
const TRACE_ID = /^[0-9a-f]{32}$/;

export const EVENT_TARGET = {
  "grok_code.session_start": "agent",
  "grok_code.model_switched": "agent",
  "grok_code.session_end": "agent",
  "grok_code.permission_mode_changed": "agent",
  "grok_code.mcp_server_connection": "agent",
  "grok_code.plugin_loaded": "agent",
  "grok_code.compaction": "agent",
  "grok_code.auth": "agent",
  "grok_code.internal_error": "agent",
  "grok_code.subagent": "agent",
  "grok_code.skill_activated": "agent",
  "grok_code.user_prompt": "llm",
  "grok_code.api_request": "llm",
  "grok_code.api_error": "llm",
  "grok_code.turn_completed": "llm",
  "grok_code.assistant_response": "llm",
  "grok_code.tool_decision": "tool",
  "grok_code.tool_result": "tool",
};

const USAGE_KEYS = ["input_tokens", "output_tokens", "cost_usd_micros"];

function targetOf(record, eventTarget) {
  const known = eventTarget[record.eventName];
  if (known) return known;
  if (record.toolUseId) return "tool";
  if (record.promptId) return "llm";
  return "agent";
}

function usableSpanId(record, envelopeTraceId) {
  const spanId = record?.spanId;
  if (typeof spanId !== "string" || !SPAN_ID.test(spanId) || /^0+$/.test(spanId)) return null;
  const traceId = typeof record.traceId === "string" ? record.traceId : "";
  if (traceId === "") return spanId;
  if (TRACE_ID.test(traceId) && traceId === envelopeTraceId) return spanId;
  return null;
}

function remember(groups, key, spanId) {
  const found = groups.get(key) ?? new Set();
  found.add(spanId);
  groups.set(key, found);
}

function operationSpanIds(records, envelopeTraceId, eventTarget = EVENT_TARGET) {
  const prompts = new Map();
  const tools = new Map();
  for (const record of records) {
    const spanId = usableSpanId(record, envelopeTraceId);
    if (!spanId) continue;
    const target = targetOf(record, eventTarget);
    if (target === "tool" && record.toolUseId) remember(tools, record.toolUseId, spanId);
    else if (target === "llm" && record.promptId) remember(prompts, record.promptId, spanId);
  }
  const hints = new Map();
  for (const [key, found] of prompts) {
    if (found.size === 1) hints.set(`llm:${key}`, [...found][0]);
  }
  for (const [key, found] of tools) {
    if (found.size === 1) hints.set(`tool:${key}`, [...found][0]);
  }
  return hints;
}

function addUsage(bucket, attributes) {
  for (const key of USAGE_KEYS) {
    const value = attributes[key];
    if (typeof value === "number" && Number.isFinite(value)) bucket[key] += value;
  }
}

export function createGrokSession(agent, ids, eventTarget = EVENT_TARGET, hints = null) {
  const llms = new Map();
  const tools = new Map();
  const usage = new Map();
  const seen = new Set();

  function assignSpanId(preferred) {
    if (typeof ids.claim === "function") return ids.claim(preferred);
    return ids.spanId();
  }

  function llmFor(record) {
    const promptId = record.promptId;
    let span = llms.get(promptId);
    if (span) return span;
    const model = typeof record.attributes?.model === "string" && record.attributes.model
      ? record.attributes.model
      : "unknown";
    const provider = knownProviderFromModel(model);
    const preferred = hints
      ? hints.get(`llm:${promptId}`) ?? null
      : (targetOf(record, eventTarget) === "llm" ? usableSpanId(record, agent.traceId) : null);
    span = openSpan({
      parent: agent,
      kind: "llm",
      spec: { model },
      ids,
      spanId: assignSpanId(preferred),
      timeUnixNano: record.timeUnixNano,
      attributes: {
        ...(promptId ? { "tracefleet.prompt.id": promptId } : {}),
        ...(record.sessionId ? { "tracefleet.session.id": record.sessionId } : {}),
        ...(provider ? { "gen_ai.provider.name": provider } : {}),
      },
    });
    llms.set(promptId, span);
    return span;
  }

  function toolFor(record) {
    const toolUseId = record.toolUseId;
    let span = tools.get(toolUseId);
    if (span) return span;
    const toolName = typeof record.attributes?.tool_name === "string" && record.attributes.tool_name
      ? record.attributes.tool_name
      : "unknown";
    const preferred = hints
      ? hints.get(`tool:${toolUseId}`) ?? null
      : (targetOf(record, eventTarget) === "tool" ? usableSpanId(record, agent.traceId) : null);
    span = openSpan({
      parent: llmFor(record),
      kind: "tool",
      spec: { toolName, toolCallId: toolUseId },
      ids,
      spanId: assignSpanId(preferred),
      timeUnixNano: record.timeUnixNano,
      attributes: {
        ...(record.sessionId ? { "tracefleet.session.id": record.sessionId } : {}),
        ...(record.promptId ? { "tracefleet.prompt.id": record.promptId } : {}),
      },
    });
    tools.set(toolUseId, span);
    return span;
  }

  function place(record) {
    const target = targetOf(record, eventTarget);
    if (target === "tool" && record.toolUseId) return toolFor(record);
    if ((target === "llm" || target === "tool") && record.promptId) return llmFor(record);
    return agent;
  }

  return {
    apply(record) {
      const span = place(record);
      const recorded = recordedAttributes(record.attributes);
      span.events.push({
        name: record.eventName,
        sequence: record.sequence,
        timeUnixNano: record.timeUnixNano,
        attributes: recorded.attributes,
      });
      if (recorded.ref && !span.attributes["gen_ai.input.messages_ref"]) {
        span.attributes["gen_ai.input.messages_ref"] = recorded.ref;
      }
      considerTime(span, record.timeUnixNano);
      if (record.eventName === "grok_code.api_request") {
        const bucket = usage.get(span) ?? { input_tokens: 0, output_tokens: 0, cost_usd_micros: 0 };
        addUsage(bucket, record.attributes);
        usage.set(span, bucket);
      }
      const opened = [];
      for (const candidate of [...llms.values(), ...tools.values()]) {
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        opened.push(candidate);
      }
      return { span, opened };
    },
    spanById(spanId) {
      if (agent.spanId === spanId) return agent;
      for (const span of llms.values()) {
        if (span.spanId === spanId) return span;
      }
      for (const span of tools.values()) {
        if (span.spanId === spanId) return span;
      }
      return null;
    },
    spans() {
      return [agent, ...llms.values(), ...tools.values()];
    },
    finish() {
      for (const [span, bucket] of usage) {
        span.attributes["gen_ai.usage.input_tokens"] = bucket.input_tokens;
        span.attributes["gen_ai.usage.output_tokens"] = bucket.output_tokens;
        span.attributes.cost_usd_micros = bucket.cost_usd_micros;
      }
      for (const llm of llms.values()) {
        const children = [...tools.values()].filter((tool) => tool.parentSpanId === llm.spanId);
        enclose(llm, children);
      }
      enclose(agent, [...llms.values(), ...tools.values()]);
      return {
        llmSpans: [...llms.values()],
        toolSpans: [...tools.values()],
      };
    },
  };
}

export function attachGrok(agent, records, ids, eventTarget = EVENT_TARGET) {
  const ordered = [...records].sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
  const hints = operationSpanIds(ordered, agent.traceId, eventTarget);
  for (const spanId of hints.values()) ids.reserve?.(spanId);
  const session = createGrokSession(agent, ids, eventTarget, hints);
  for (const record of ordered) session.apply(record);
  return session.finish();
}
