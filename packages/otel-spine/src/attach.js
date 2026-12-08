import { knownProviderFromModel } from "./degrade.js";
import { publicAttributes } from "./identity.js";
import { considerTime, enclose, openSpan } from "./spans.js";

const EVENT_TARGET = {
  "grok_code.session_start": "agent",
  "grok_code.model_switched": "agent",
  "grok_code.session_end": "agent",
  "grok_code.user_prompt": "llm",
  "grok_code.api_request": "llm",
  "grok_code.turn_completed": "llm",
  "grok_code.assistant_response": "llm",
  "grok_code.tool_decision": "tool",
  "grok_code.tool_result": "tool",
};

const USAGE_KEYS = ["input_tokens", "output_tokens", "cost_usd_micros"];

function targetOf(record) {
  const known = EVENT_TARGET[record.eventName];
  if (known) return known;
  if (record.toolUseId) return "tool";
  if (record.promptId) return "llm";
  return "agent";
}

function addUsage(bucket, attributes) {
  for (const key of USAGE_KEYS) {
    const value = attributes[key];
    if (typeof value === "number" && Number.isFinite(value)) bucket[key] += value;
  }
}

export function createGrokSession(agent, ids) {
  const llms = new Map();
  const tools = new Map();
  const usage = new Map();
  const seen = new Set();

  function llmFor(record) {
    const promptId = record.promptId;
    let span = llms.get(promptId);
    if (span) return span;
    const model = typeof record.attributes?.model === "string" && record.attributes.model
      ? record.attributes.model
      : "unknown";
    const provider = knownProviderFromModel(model);
    span = openSpan({
      parent: agent,
      kind: "llm",
      spec: { model },
      ids,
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
    span = openSpan({
      parent: llmFor(record),
      kind: "tool",
      spec: { toolName, toolCallId: toolUseId },
      ids,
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
    const target = targetOf(record);
    if (target === "tool" && record.toolUseId) return toolFor(record);
    if ((target === "llm" || target === "tool") && record.promptId) return llmFor(record);
    return agent;
  }

  return {
    apply(record) {
      const span = place(record);
      span.events.push({
        name: record.eventName,
        sequence: record.sequence,
        timeUnixNano: record.timeUnixNano,
        attributes: publicAttributes(record.attributes),
      });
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
    detach(spanIds) {
      const drop = new Set(spanIds);
      for (const [span, bucket] of usage) {
        if (!drop.has(span.spanId)) continue;
        span.attributes["gen_ai.usage.input_tokens"] = bucket.input_tokens;
        span.attributes["gen_ai.usage.output_tokens"] = bucket.output_tokens;
        span.attributes.cost_usd_micros = bucket.cost_usd_micros;
        usage.delete(span);
      }
      for (const [key, span] of tools) {
        if (!drop.has(span.spanId)) continue;
        tools.delete(key);
        seen.delete(span);
      }
      for (const [key, span] of llms) {
        if (!drop.has(span.spanId)) continue;
        llms.delete(key);
        seen.delete(span);
      }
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

export function attachGrok(agent, records, ids) {
  const ordered = [...records].sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
  const session = createGrokSession(agent, ids);
  for (const record of ordered) session.apply(record);
  return session.finish();
}
