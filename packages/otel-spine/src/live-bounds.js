export const DEFAULT_MEM_WINDOW_MS = 28_800_000;

export function liveLimits(env = {}) {
  const raw = env.TRACEFLEET_LIVE_MEM_WINDOW_MS;
  if (raw == null || String(raw).trim() === "") return { windowMs: DEFAULT_MEM_WINDOW_MS };
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return { windowMs: DEFAULT_MEM_WINDOW_MS };
  const windowMs = Number(text);
  if (!Number.isSafeInteger(windowMs)) return { windowMs: DEFAULT_MEM_WINDOW_MS };
  return { windowMs };
}

export function spanIsOpen(span) {
  const code = span?.status?.code;
  return code !== "ok" && code !== "error";
}

export function spanInstantMs(span) {
  const nano = span?.endTimeUnixNano ?? span?.startTimeUnixNano;
  if (nano == null || nano === "") return null;
  try {
    const value = Number(BigInt(nano) / 1000000n);
    if (!Number.isSafeInteger(value)) return null;
    return value;
  } catch {
    return null;
  }
}

export function chooseResident(spans, nowMs, windowMs) {
  const cutoff = nowMs - windowMs;
  const keep = [];
  const evict = [];
  for (const span of spans) {
    if (spanIsOpen(span)) {
      keep.push(span);
      continue;
    }
    const instant = spanInstantMs(span);
    if (instant == null || instant >= cutoff) keep.push(span);
    else evict.push(span);
  }
  return { keep, evict, cutoff };
}

export function pageSpans(rows, { from = null, to = null, offset = 0, limit = null } = {}) {
  const filtered = [];
  for (const row of rows) {
    const instant = spanInstantMs(row);
    if (instant == null) {
      if (from == null && to == null) filtered.push(row);
      continue;
    }
    if (from != null && instant < from) continue;
    if (to != null && instant > to) continue;
    filtered.push(row);
  }
  filtered.sort((left, right) => {
    const leftMs = spanInstantMs(left) ?? 0;
    const rightMs = spanInstantMs(right) ?? 0;
    if (leftMs !== rightMs) return leftMs - rightMs;
    const leftId = String(left.spanId || "");
    const rightId = String(right.spanId || "");
    if (leftId < rightId) return -1;
    if (leftId > rightId) return 1;
    return 0;
  });
  const start = offset > filtered.length ? filtered.length : offset;
  const size = limit == null ? filtered.length - start : limit;
  return {
    total: filtered.length,
    offset: start,
    limit: size,
    spans: filtered.slice(start, start + size),
  };
}
