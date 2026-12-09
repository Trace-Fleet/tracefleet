import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function resolveDashboardTime(value, nowMs) {
  if (value === "now") return nowMs;
  const relative = /^now-(\d+)([smhd])$/.exec(value);
  if (relative) return nowMs - Number(relative[1]) * UNITS[relative[2]];
  const absolute = Date.parse(value);
  if (Number.isFinite(absolute)) return absolute;
  throw new Error(`bad dashboard time ${value}`);
}

function assertTraceId(traceId) {
  if (typeof traceId !== "string" || !/^[0-9a-f]{32}$/.test(traceId)) {
    throw new Error("trace id must be 32 hex characters");
  }
}

function assertLoopback(grafanaUrl) {
  let url;
  try {
    url = new URL(grafanaUrl);
  } catch {
    throw new Error("grafana url must be loopback");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("grafana url must be loopback");
  }
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
    throw new Error("grafana url must be loopback");
  }
  return url;
}

export function panelQueryBody(dashboard, traceId, nowMs = Date.now()) {
  assertTraceId(traceId);
  const panel = (dashboard.panels ?? []).find((item) => item.id === 2 && item.type === "traces");
  if (!panel?.targets?.[0]) throw new Error("dashboard has no traces panel target");
  const target = structuredClone(panel.targets[0]);
  if (typeof target.query !== "string") throw new Error("traces panel target has no query");
  target.query = target.query.replaceAll("${traceId}", traceId);
  if (dashboard.time?.from == null || dashboard.time?.to == null) {
    throw new Error("dashboard has no time range");
  }
  return {
    from: String(resolveDashboardTime(dashboard.time.from, nowMs)),
    to: String(resolveDashboardTime(dashboard.time.to, nowMs)),
    queries: [target],
  };
}

export function spanCount(payload) {
  const results = payload?.results;
  if (!results || typeof results !== "object") throw new Error("grafana query returned no results");
  let count = 0;
  for (const result of Object.values(results)) {
    if (result?.error) throw new Error(String(result.error));
    if (typeof result?.status === "number" && result.status >= 400) {
      throw new Error(`query status ${result.status}`);
    }
    for (const frame of result?.frames ?? []) {
      const columns = frame?.data?.values ?? [];
      let rows = 0;
      for (const column of columns) {
        if (Array.isArray(column) && column.length > rows) rows = column.length;
      }
      count += rows;
    }
  }
  return count;
}

export async function queryPanel({
  grafanaUrl,
  dashboard,
  traceId,
  nowMs = Date.now(),
  fetchImpl = fetch,
}) {
  const endpoint = assertLoopback(grafanaUrl);
  endpoint.pathname = "/api/ds/query";
  endpoint.search = "";
  const body = panelQueryBody(dashboard, traceId, nowMs);
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`grafana query returned ${response.status}`);
  }
  if (!response.ok && !payload?.results) {
    throw new Error(payload?.message || payload?.error || `grafana query returned ${response.status}`);
  }
  const count = spanCount(payload);
  if (count < 1) throw new Error("grafana query returned no spans");
  return { count, body };
}

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return null;
  return process.argv[index + 1];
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
  const dashboardPath = argument("--dashboard");
  const traceId = argument("--trace-id");
  const grafanaUrl = argument("--grafana") ?? "http://127.0.0.1:3001";
  if (!dashboardPath || !traceId) {
    console.error("usage: panel-query.mjs --dashboard <file> --trace-id <id> [--grafana <url>]");
    process.exit(2);
  }
  const dashboard = JSON.parse(readFileSync(dashboardPath, "utf8"));
  const result = await queryPanel({ grafanaUrl, dashboard, traceId });
  console.log(`spans=${result.count}`);
}

if (isDirectRun()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
