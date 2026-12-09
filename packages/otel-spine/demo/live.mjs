#!/usr/bin/env node
import { realpathSync, writeSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { startLive } from "./live-server.mjs";

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function whole(value, name, max) {
  if (value == null) return undefined;
  if (!/^\d+$/.test(value)) throw new Error(`bad ${name}`);
  const number = Number(value);
  if (number > max) throw new Error(`bad ${name}`);
  return number;
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: "string" },
      backend: { type: "string" },
      "log-port": { type: "string" },
      "fixture-gap-ms": { type: "string" },
    },
  });
  const live = await startLive({
    port: whole(values.port, "port", 65535),
    logPort: whole(values["log-port"], "log-port", 65535),
    backend: values.backend,
    fixtureGapMs: whole(values["fixture-gap-ms"], "fixture-gap-ms", 600000),
  });
  writeSync(1, `listening 127.0.0.1:${live.port} backend=${live.backend} log=${live.logPort}\n`);
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    try {
      await live.shutdown();
      process.exit(0);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeSync(2, `${message}\n`);
      process.exit(1);
    }
  }
  process.on("SIGINT", () => {
    void stop();
  });
  process.on("SIGTERM", () => {
    void stop();
  });
}

if (isDirectRun()) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    writeSync(2, `${message}\n`);
    process.exit(2);
  });
}
