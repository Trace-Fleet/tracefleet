import { mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createExporter } from "../src/index.js";
import { assertLoopback, assertOutsideRepo, tracefleetStateDir } from "./paths.mjs";

export async function loadSpans(dir, endpoint = "http://127.0.0.1:4318", env = process.env) {
  assertLoopback(endpoint);
  const outDir = assertOutsideRepo(join(tracefleetStateDir(env), "load-spans"));
  const text = readFileSync(join(dir, "spans.jsonl"), "utf8").trim();
  if (!text) throw new Error("spans.jsonl is empty");
  const spans = text.split("\n").map((line) => JSON.parse(line));
  mkdirSync(outDir, { recursive: true });
  const jsonlPath = join(outDir, "reload-spans.jsonl");
  rmSync(jsonlPath, { force: true });
  const exporter = createExporter({
    jsonlPath,
    otlpEndpoint: endpoint,
    otlpTimeoutMs: 5000,
  });
  for (const span of spans) exporter.exportSpan(span);
  await exporter.flush();
  const ids = [...new Set(spans.map((span) => span.traceId))];
  console.log(`posted=${spans.length} traces=${ids.join(",")} endpoint=${endpoint}`);
  console.log(spans.map((span) => `${span.name} span=${span.spanId} parent=${span.parentSpanId ?? "-"}`).join("\n"));
  return { posted: spans.length, traceIds: ids, endpoint, jsonlPath };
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
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: load-spans.mjs <dir> [otlp-endpoint]");
    process.exit(1);
  }
  await loadSpans(resolve(dir), process.argv[3] || "http://127.0.0.1:4318");
}

if (isDirectRun()) {
  await main();
}
