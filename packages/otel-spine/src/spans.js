import { publicAttributes } from "./identity.js";

const SPAN_NAMES = {
  agent: (spec) => `invoke_agent ${spec.agentName}`,
  llm: (spec) => `chat ${spec.model}`,
  tool: (spec) => `execute_tool ${spec.toolName}`,
  skill: (spec) => `skill ${spec.skillName}`,
  subagent: (spec) => `subagent ${spec.agentName}`,
};

const SPAN_ATTRIBUTES = {
  agent: (spec) => ({
    "gen_ai.operation.name": "invoke_agent",
    "gen_ai.agent.name": spec.agentName,
  }),
  subagent: (spec) => ({
    "gen_ai.operation.name": "invoke_agent",
    "gen_ai.agent.name": spec.agentName,
  }),
  llm: (spec) => ({
    "gen_ai.operation.name": "chat",
    "gen_ai.request.model": spec.model,
  }),
  tool: (spec) => ({
    "gen_ai.operation.name": "execute_tool",
    "gen_ai.tool.name": spec.toolName,
    "gen_ai.tool.call.id": spec.toolCallId,
  }),
  skill: (spec) => ({
    "tracefleet.skill.name": spec.skillName,
    "gen_ai.skill.name": spec.skillName,
    "gen_ai.skill.source.uri": textOrUndefined(spec.sourceUri),
    "vcs.ref.head.revision": textOrUndefined(spec.revision),
    "vcs.repository.url.full": textOrUndefined(spec.repositoryUrl),
    "artifact.hash": textOrUndefined(spec.hash),
  }),
};

function textOrUndefined(value) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function withConversation(attributes) {
  const session = attributes["tracefleet.session.id"];
  if (typeof session === "string" && session.length > 0 && attributes["gen_ai.conversation.id"] == null) {
    attributes["gen_ai.conversation.id"] = session;
  }
  return attributes;
}

export function createIds(start = 1) {
  let next = start;
  const issued = new Set();
  const reserved = new Set();
  function blocked(hex) {
    return issued.has(hex) || reserved.has(hex);
  }
  function take(width) {
    let hex;
    do {
      const value = next;
      next += 1;
      hex = value.toString(16).padStart(width, "0");
    } while (blocked(hex));
    issued.add(hex);
    reserved.delete(hex);
    return hex;
  }
  return {
    traceId() {
      return take(32);
    },
    spanId() {
      return take(16);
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
      return take(16);
    },
  };
}

function spanName(kind, spec) {
  const name = SPAN_NAMES[kind]?.(spec);
  if (!name || name.endsWith(" ") || name.includes("undefined")) {
    throw new Error(`incomplete ${kind} span`);
  }
  return name;
}

export function openSpan({
  parent = null,
  kind,
  spec,
  ids,
  attributes = {},
  timeUnixNano = null,
  traceState = null,
  spanId = null,
}) {
  return {
    traceId: parent?.traceId ?? ids.traceId(),
    spanId: typeof spanId === "string" && spanId.length > 0 ? spanId : ids.spanId(),
    parentSpanId: parent?.spanId ?? null,
    name: spanName(kind, spec),
    kind,
    attributes: withConversation(publicAttributes({ ...SPAN_ATTRIBUTES[kind](spec), ...attributes })),
    events: [],
    links: [],
    startTimeUnixNano: timeUnixNano,
    endTimeUnixNano: timeUnixNano,
    traceState: traceState ?? parent?.traceState ?? null,
    flags: "01",
    resource: {},
  };
}

export function considerTime(span, timeUnixNano) {
  if (timeUnixNano == null || timeUnixNano === "") return;
  const time = BigInt(timeUnixNano);
  if (span.startTimeUnixNano == null || time < BigInt(span.startTimeUnixNano)) {
    span.startTimeUnixNano = time.toString();
  }
  if (span.endTimeUnixNano == null || time > BigInt(span.endTimeUnixNano)) {
    span.endTimeUnixNano = time.toString();
  }
}

export function enclose(parent, children) {
  for (const child of children) {
    considerTime(parent, child.startTimeUnixNano);
    considerTime(parent, child.endTimeUnixNano);
  }
}

function indexSpans(spans) {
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
  const order = (left, right) => {
    const leftTime = BigInt(left.startTimeUnixNano ?? "0");
    const rightTime = BigInt(right.startTimeUnixNano ?? "0");
    if (leftTime < rightTime) return -1;
    if (leftTime > rightTime) return 1;
    if (left.spanId < right.spanId) return -1;
    if (left.spanId > right.spanId) return 1;
    return 0;
  };
  for (const list of children.values()) list.sort(order);
  roots.sort(order);
  return { children, roots };
}

export function formatChain(spans) {
  const { children, roots } = indexSpans(spans);
  const names = [];
  let span = roots[0];
  while (span) {
    names.push(span.name);
    span = (children.get(span.spanId) ?? [])[0];
  }
  return names.join(" > ");
}

export function formatTree(spans) {
  const { children, roots } = indexSpans(spans);
  const lines = [];
  function walk(span, depth) {
    const parent = span.parentSpanId ?? "-";
    lines.push(`${"  ".repeat(depth)}${span.name} trace=${span.traceId} span=${span.spanId} parent=${parent}`);
    for (const child of children.get(span.spanId) ?? []) walk(child, depth + 1);
  }
  for (const root of roots) walk(root, 0);
  return lines.join("\n");
}
