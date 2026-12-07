import { Buffer } from "node:buffer";

function readVarint(buf, offset) {
  let value = 0n;
  let shift = 0n;
  let pos = offset;
  for (let i = 0; i < 10; i += 1) {
    if (pos >= buf.length) throw new Error("truncated protobuf");
    const byte = buf[pos];
    pos += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, offset: pos };
    shift += 7n;
  }
  throw new Error("truncated protobuf");
}

function take(buf, offset, size) {
  if (!Number.isSafeInteger(size) || size < 0 || offset + size > buf.length) {
    throw new Error("truncated protobuf");
  }
  return buf.subarray(offset, offset + size);
}

function readFields(buf) {
  const fields = new Map();
  let offset = 0;
  while (offset < buf.length) {
    const key = readVarint(buf, offset);
    offset = key.offset;
    const fieldNum = Number(key.value >> 3n);
    const wire = Number(key.value & 7n);
    if (!Number.isSafeInteger(fieldNum) || fieldNum <= 0) throw new Error("invalid protobuf field");
    let raw;
    if (wire === 0) {
      const parsed = readVarint(buf, offset);
      offset = parsed.offset;
      raw = parsed.value;
    } else if (wire === 1) {
      raw = take(buf, offset, 8);
      offset += 8;
    } else if (wire === 2) {
      const length = readVarint(buf, offset);
      offset = length.offset;
      const size = Number(length.value);
      raw = take(buf, offset, size);
      offset += size;
    } else if (wire === 5) {
      raw = take(buf, offset, 4);
      offset += 4;
    } else {
      throw new Error(`unsupported protobuf wire type ${wire}`);
    }
    const list = fields.get(fieldNum);
    if (list) list.push(raw);
    else fields.set(fieldNum, [raw]);
  }
  return fields;
}

function first(fields, fieldNum) {
  return fields.get(fieldNum)?.[0] ?? null;
}

function all(fields, fieldNum) {
  return fields.get(fieldNum) ?? [];
}

function text(fields, fieldNum) {
  const raw = first(fields, fieldNum);
  return raw ? Buffer.from(raw).toString("utf8") : "";
}

function varintToJson(value) {
  if (value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
  return value.toString();
}

function fixed64(raw) {
  return Buffer.from(raw).readBigUInt64LE(0);
}

function fixed32(raw) {
  return Buffer.from(raw).readUInt32LE(0);
}

function hexId(raw) {
  if (!raw || raw.length === 0) return "";
  const hex = Buffer.from(raw).toString("hex");
  return /^0+$/.test(hex) ? "" : hex;
}

function stringOrNull(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function decodeAny(buf) {
  const fields = readFields(buf);
  if (fields.has(1)) return text(fields, 1);
  if (fields.has(2)) return first(fields, 2) !== 0n;
  if (fields.has(3)) return varintToJson(first(fields, 3));
  if (fields.has(4)) return Buffer.from(first(fields, 4)).readDoubleLE(0);
  if (fields.has(5)) {
    return all(readFields(first(fields, 5)), 1).map((item) => decodeAny(item));
  }
  if (fields.has(6)) return decodeKeyValues(first(fields, 6));
  if (fields.has(7)) return Buffer.from(first(fields, 7)).toString("hex");
  return null;
}

function decodeKeyValue(buf) {
  const fields = readFields(buf);
  const key = text(fields, 1);
  const valueBuf = first(fields, 2);
  return [key, valueBuf ? decodeAny(valueBuf) : null];
}

function decodeKeyValues(buf) {
  const out = {};
  if (!buf) return out;
  for (const raw of all(readFields(buf), 1)) {
    const [key, value] = decodeKeyValue(raw);
    out[key] = value;
  }
  return out;
}

function decodeLog(buf, resource, scopeName) {
  const fields = readFields(buf);
  const attributes = {};
  for (const raw of all(fields, 6)) {
    const [key, value] = decodeKeyValue(raw);
    attributes[key] = value;
  }
  let eventName = text(fields, 12);
  if (!eventName && fields.has(5)) {
    const body = decodeAny(first(fields, 5));
    if (typeof body === "string") eventName = body;
  }
  const time = fields.has(1) ? fixed64(first(fields, 1)) : 0n;
  const sequence = attributes["event.sequence"];
  return {
    eventName,
    sequence: typeof sequence === "number" ? sequence : null,
    timeUnixNano: time.toString(),
    flags: fields.has(8) ? fixed32(first(fields, 8)) : 0,
    traceId: fields.has(9) ? hexId(first(fields, 9)) : "",
    spanId: fields.has(10) ? hexId(first(fields, 10)) : "",
    sessionId: stringOrNull(attributes["session.id"]),
    promptId: stringOrNull(attributes["prompt.id"]),
    toolUseId: stringOrNull(attributes["tool_use_id"]),
    attributes,
    resource,
    scopeName,
  };
}

export function decodeExportLogs(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const records = [];
  for (const resourceLogs of all(readFields(buf), 1)) {
    const resourceFields = readFields(resourceLogs);
    const resource = decodeKeyValues(first(resourceFields, 1));
    for (const scopeLogs of all(resourceFields, 2)) {
      const scopeFields = readFields(scopeLogs);
      const scopeBuf = first(scopeFields, 1);
      const scopeName = scopeBuf ? text(readFields(scopeBuf), 1) : "";
      for (const logBuf of all(scopeFields, 2)) {
        records.push(decodeLog(logBuf, resource, scopeName));
      }
    }
  }
  return records;
}
