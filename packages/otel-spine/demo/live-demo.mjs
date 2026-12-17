import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyProvenance,
  createExporter,
  decodeExportLogs,
  chooseDelegation,
  openSpan,
  preferredSpanAttributes,
  publicAttributes,
  readPreferredProvider,
  runWorker,
  traceEnv,
} from "../src/index.js";
import { assertOutsideRepo, tracefleetStateDir } from "./paths.mjs";

export const DEFAULT_OTLP_ENDPOINT = "http://127.0.0.1:4319/v1/traces";

const identityKeys = [
  ["user", "email"].join("."),
  ["team", "id"].join("."),
  ["user", "id"].join("."),
];

function defaultRunDir(env = process.env) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return join(tracefleetStateDir(env), "live-demo", stamp);
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export async function runLiveDemo(dir = defaultRunDir(), env = process.env) {
  const out = assertOutsideRepo(dir);
  mkdirSync(join(out, "ws"), { recursive: true });
  const hex = (n) => randomBytes(n).toString("hex");
  const ids = { traceId: () => hex(16), spanId: () => hex(8) };
  const logBodies = [];
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      seen.push({ url: req.url, bytes: body.length, ct: req.headers["content-type"] });
      if (req.url === "/v1/logs") logBodies.push(body);
      const contentType = req.headers["content-type"] || "application/json";
      res.writeHead(200, { "content-type": contentType });
      res.end(contentType.includes("json") ? "{}" : "");
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("log receiver did not bind");
    const logPort = address.port;
    console.log(`receiver listening 127.0.0.1:${logPort}`);
    const t0 = Date.now();
    const preference = readPreferredProvider(env);
    const chosen = chooseDelegation({ explicit: null, preference, fallback: "xai" });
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
      attributes: { "tracefleet.delegated_by": "chief-of-staff" },
      traceState: "tracefleet=delegator:chief-of-staff",
    });
    const childEnv = {
      ...env,
      ...traceEnv(delegation, {}),
      GROK_EXTERNAL_OTEL: "1",
      OTEL_LOGS_EXPORTER: "otlp",
      OTEL_METRICS_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${logPort}`,
    };
    console.log(`chief-of-staff delegates trace=${delegation.traceId} span=${delegation.spanId}`);
    const args = [
      "--always-approve",
      "--output-format",
      "json",
      "--cwd",
      join(out, "ws"),
      "-p",
      "Use the terminal tool to run `echo tracefleet-demo`, then reply with exactly: done",
    ];
    const stdout = [];
    const stderr = [];
    const child = spawn("grok", args, { env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    const code = await new Promise((resolve) => child.on("close", resolve));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const grokMs = Date.now() - t0;
    let result = {};
    try {
      result = JSON.parse(Buffer.concat(stdout).toString());
    } catch {
      result = {};
    }
    writeFileSync(join(out, "grok-stdout.json"), JSON.stringify({
      exit: code,
      text: result.text,
      sessionId: result.sessionId,
      duration_ms: result.duration_ms,
      num_turns: result.num_turns,
      usage: result.usage,
      total_cost_usd: result.total_cost_usd,
      is_error: result.is_error,
    }, null, 2));
    writeFileSync(join(out, "grok-stderr.txt"), Buffer.concat(stderr).toString().slice(0, 2000));
    const records = logBodies.flatMap((body) => {
      try {
        return decodeExportLogs(body);
      } catch {
        return [];
      }
    });
    const idValues = new Set();
    for (const rec of records) {
      for (const key of identityKeys) {
        const value = rec.attributes?.[key] ?? rec.resource?.[key];
        if (value) idValues.add(String(value));
      }
    }
    const requests = seen.reduce((acc, row) => {
      acc[row.url] = (acc[row.url] || 0) + 1;
      return acc;
    }, {});
    console.log(`grok exit=${code} wall=${grokMs}ms log_records=${records.length} otlp_requests=${JSON.stringify(requests)}`);
    if (code !== 0 || records.length === 0) throw new Error("REAL RUN FAILED");
    rmSync(join(out, "spans.jsonl"), { force: true });
    const exporter = createExporter({
      jsonlPath: join(out, "spans.jsonl"),
      otlpEndpoint: DEFAULT_OTLP_ENDPOINT,
    });
    const worker = runWorker(records, { ids, parentEnv: childEnv });
    for (const span of [root, delegation]) {
      span.startTimeUnixNano = worker.agent.startTimeUnixNano;
      span.endTimeUnixNano = worker.agent.endTimeUnixNano;
    }
    const resource = publicAttributes(records.find((rec) => rec.resource)?.resource ?? {});
    const spans = [root, delegation, ...worker.spans];
    applyProvenance(spans);
    for (const span of spans) {
      span.resource = resource;
      exporter.exportSpan(span);
    }
    await exporter.flush();
    const byParent = new Map();
    for (const span of spans) {
      const list = byParent.get(span.parentSpanId ?? "") ?? [];
      list.push(span);
      byParent.set(span.parentSpanId ?? "", list);
    }
    const base = BigInt(root.startTimeUnixNano);
    const lines = [];
    const walk = (span, depth) => {
      const startMs = Number((BigInt(span.startTimeUnixNano) - base) / 1000000n);
      const durMs = Number((BigInt(span.endTimeUnixNano) - BigInt(span.startTimeUnixNano)) / 1000000n);
      const parent = span.parentSpanId ? span.parentSpanId.slice(0, 8) : "-";
      lines.push(`${"  ".repeat(depth)}${span.name}  +${startMs}ms  dur=${durMs}ms  span=${span.spanId.slice(0, 8)} parent=${parent} events=${span.events.length}`);
      const children = (byParent.get(span.spanId) ?? [])
        .sort((a, b) => Number(BigInt(a.startTimeUnixNano) - BigInt(b.startTimeUnixNano)));
      for (const childSpan of children) walk(childSpan, depth + 1);
    };
    walk(root, 0);
    const tree = `trace=${root.traceId}\n${lines.join("\n")}`;
    console.log(tree);
    console.log(`spans=${spans.length} same_trace=${spans.every((span) => span.traceId === root.traceId)} otlp=${DEFAULT_OTLP_ENDPOINT}`);
    writeFileSync(join(out, "tree.txt"), `${tree}\n`);
    writeFileSync(join(out, "idvalues.count"), String(idValues.size));
    writeFileSync(join(out, ".idvalues"), [...idValues].join("\n"), { mode: 0o600 });
    return { tree, spans: spans.length, out };
  } finally {
    server.close();
  }
}

if (isDirectRun()) {
  const dir = process.argv[2] || defaultRunDir();
  try {
    await runLiveDemo(dir);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
