import { publicAttributes } from "./identity.js";

const RELATION = "tracefleet.prov.relation";
const USED = "used";

const CONTENT_KEYS = new Set([
  "prompt",
  "response",
  "tool_parameters",
  "tool_input",
  "tool_output",
  "full_command",
  "error_message",
  "file_path",
]);

const GATE_KEYS = new Set([
  "OTEL_LOG_USER_PROMPTS",
  "OTEL_LOG_TOOL_DETAILS",
  "OTEL_LOG_TOOL_CONTENT",
  "OTEL_LOG_ASSISTANT_RESPONSES",
]);

const VERSION_KEYS = [
  "vcs.ref.head.revision",
  "vcs.repository.url.full",
  "artifact.hash",
];

const INPUT_REF = "gen_ai.input.messages_ref";

function flat(value) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function text(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function gateOn(value) {
  if (value === true || value === 1) return true;
  if (typeof value !== "string") return false;
  const flag = value.trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes" || flag === "on";
}

function gateOff(value) {
  if (value === false || value === 0) return true;
  if (typeof value !== "string") return false;
  const flag = value.trim().toLowerCase();
  return flag === "0" || flag === "false" || flag === "no" || flag === "off" || flag === "";
}

function isAbsoluteUri(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "file:" || url.protocol === "urn:";
  } catch {
    return false;
  }
}

function inputRef(attributes) {
  const prompt = text(attributes["prompt.id"]) ?? text(attributes["tracefleet.prompt.id"]);
  if (prompt) return `urn:tracefleet:prompt:${encodeURIComponent(prompt)}`;
  const tool = text(attributes["tool_use_id"]) ?? text(attributes["gen_ai.tool.call.id"]);
  if (tool) return `urn:tracefleet:tool:${encodeURIComponent(tool)}`;
  const session = text(attributes["session.id"]) ?? text(attributes["tracefleet.session.id"]);
  if (session) return `urn:tracefleet:session:${encodeURIComponent(session)}`;
  return "urn:tracefleet:input";
}

export function recordedAttributes(attributes) {
  const source = publicAttributes(attributes);
  const clean = {};
  const dropped = [];
  let gated = false;
  for (const [key, value] of Object.entries(source)) {
    if (CONTENT_KEYS.has(key)) {
      dropped.push(flat(value));
      continue;
    }
    if (GATE_KEYS.has(key)) {
      if (gateOn(value)) gated = true;
      else if (typeof value === "string" && !gateOff(value)) dropped.push(value);
      continue;
    }
    if (key === INPUT_REF) {
      if (isAbsoluteUri(value)) clean[key] = value;
      continue;
    }
    clean[key] = value;
  }
  const current = clean[INPUT_REF];
  if (typeof current === "string" && dropped.some((item) => item && current.includes(item))) {
    delete clean[INPUT_REF];
  }
  let ref = null;
  if (dropped.length > 0 || gated) {
    ref = text(clean[INPUT_REF]) ?? inputRef(clean);
  }
  return { attributes: clean, ref };
}

function scrub(span) {
  if (!span.attributes || typeof span.attributes !== "object") span.attributes = {};
  let eventRef = null;
  for (const event of span.events ?? []) {
    const recorded = recordedAttributes(event.attributes);
    event.attributes = recorded.attributes;
    if (!eventRef && recorded.ref) eventRef = recorded.ref;
  }
  const own = recordedAttributes(span.attributes);
  span.attributes = own.attributes;
  if (text(span.attributes[INPUT_REF])) return;
  const ref = own.ref ?? eventRef;
  if (ref) span.attributes[INPUT_REF] = ref;
}

function mirrorConversation(span) {
  const session = text(span.attributes?.["tracefleet.session.id"]);
  if (session && span.attributes["gen_ai.conversation.id"] == null) {
    span.attributes["gen_ai.conversation.id"] = session;
  }
}

function liftInputs(span) {
  for (const event of span.events ?? []) {
    const attributes = event.attributes ?? {};
    if (event.name === "grok_code.skill_activated") {
      const name = text(attributes["gen_ai.skill.name"]) ?? text(attributes["skill.name"]);
      if (name && !text(span.attributes["gen_ai.skill.name"])) {
        span.attributes["gen_ai.skill.name"] = name;
        if (!text(span.attributes["tracefleet.skill.name"])) span.attributes["tracefleet.skill.name"] = name;
      }
      const uri = text(attributes["gen_ai.skill.source.uri"]) ?? (isAbsoluteUri(attributes.skill_source) ? attributes.skill_source : null);
      if (uri && !text(span.attributes["gen_ai.skill.source.uri"])) {
        span.attributes["gen_ai.skill.source.uri"] = uri;
      }
    }
    for (const key of VERSION_KEYS) {
      const value = text(attributes[key]);
      if (value && !text(span.attributes[key])) span.attributes[key] = value;
    }
  }
}

function versionOf(span) {
  const attributes = {};
  for (const key of VERSION_KEYS) {
    const value = text(span.attributes?.[key]);
    if (value) attributes[key] = value;
  }
  return attributes;
}

function linkUsed(span, target, attributes = {}) {
  if (!span || !target) return;
  const traceId = text(target.traceId);
  const spanId = text(target.spanId);
  if (!traceId || !spanId) return;
  if (span.traceId === traceId && span.spanId === spanId) return;
  if (span.parentSpanId && span.parentSpanId === spanId && span.traceId === traceId) return;
  if (!Array.isArray(span.links)) span.links = [];
  if (span.links.some((link) => link.traceId === traceId && link.spanId === spanId)) return;
  span.links.push({
    traceId,
    spanId,
    attributes: publicAttributes({
      [RELATION]: USED,
      ...attributes,
    }),
  });
}

function bySequence(left, right) {
  const order = sequenceOf(left) - sequenceOf(right);
  if (order !== 0) return order;
  if (left.spanId < right.spanId) return -1;
  if (left.spanId > right.spanId) return 1;
  return 0;
}

function sequenceOf(span) {
  let min = null;
  for (const event of span.events ?? []) {
    if (typeof event.sequence !== "number") continue;
    if (min == null || event.sequence < min) min = event.sequence;
  }
  return min ?? 0;
}

function childrenByParent(spans) {
  const children = new Map();
  for (const span of spans) {
    if (!text(span?.parentSpanId)) continue;
    const list = children.get(span.parentSpanId) ?? [];
    list.push(span);
    children.set(span.parentSpanId, list);
  }
  return children;
}

function descendants(span, children) {
  const out = [];
  const walk = (spanId) => {
    for (const child of children.get(spanId) ?? []) {
      out.push(child);
      walk(child.spanId);
    }
  };
  walk(span.spanId);
  return out;
}

function linkEarlierTools(spans) {
  const groups = new Map();
  for (const span of spans) {
    if (span.kind !== "tool") continue;
    const prompt = text(span.attributes?.["tracefleet.prompt.id"]);
    if (!prompt) continue;
    const list = groups.get(prompt) ?? [];
    list.push(span);
    groups.set(prompt, list);
  }
  for (const list of groups.values()) {
    list.sort(bySequence);
    for (let index = 0; index < list.length; index += 1) {
      for (let earlier = 0; earlier < index; earlier += 1) {
        linkUsed(list[index], list[earlier], versionOf(list[earlier]));
      }
    }
  }
}

function singlePrompt(spans) {
  const found = new Set();
  for (const span of spans) {
    const prompt = text(span.attributes?.["tracefleet.prompt.id"]);
    if (prompt) found.add(prompt);
  }
  return found.size === 1 ? [...found][0] : null;
}

function linkDelegation(spans) {
  const children = childrenByParent(spans);
  for (const span of spans) {
    if (span.kind !== "subagent") continue;
    const below = descendants(span, children);
    for (const child of below) {
      if (child.kind !== "tool" && child.kind !== "skill") continue;
      linkUsed(span, child, versionOf(child));
    }
    if (!text(span.attributes["tracefleet.prompt.id"])) {
      const prompt = singlePrompt(below);
      if (prompt) span.attributes["tracefleet.prompt.id"] = prompt;
    }
  }
}

export function applyProvenance(spans) {
  const list = Array.isArray(spans) ? spans : [];
  for (const span of list) {
    scrub(span);
    mirrorConversation(span);
    liftInputs(span);
  }
  linkEarlierTools(list);
  linkDelegation(list);
  return list;
}
