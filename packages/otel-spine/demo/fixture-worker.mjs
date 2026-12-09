#!/usr/bin/env node
import { realpathSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultFixtureDir, loadFixture, rebaseRecordTimes } from "../src/replay.js";

const MAX_GAP_MS = 10000;

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

function gapOverride(env) {
  const raw = env.TRACEFLEET_FIXTURE_GAP_MS;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  if (!/^\d+$/.test(raw.trim())) throw new Error("bad fixture gap");
  return Number(raw.trim());
}

function gaps(records, override) {
  const waits = [];
  for (let i = 0; i < records.length; i += 1) {
    if (i === 0) {
      waits.push(0);
      continue;
    }
    if (override != null) {
      waits.push(override);
      continue;
    }
    const delta = BigInt(records[i].timeUnixNano || "0") - BigInt(records[i - 1].timeUnixNano || "0");
    if (delta <= 0n) waits.push(0);
    else waits.push(Math.min(Number(delta / 1000000n), MAX_GAP_MS));
  }
  return waits;
}

function writeLine(text) {
  return new Promise((resolve, reject) => {
    process.stdout.write(text, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function replayFixture(env = process.env, now = () => Date.now()) {
  const records = loadFixture(defaultFixtureDir()).sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
  const waits = gaps(records, gapOverride(env));
  const origin = (BigInt(now()) * 1000000n).toString();
  const shifted = rebaseRecordTimes(records, origin);
  for (let i = 0; i < shifted.length; i += 1) {
    if (waits[i] > 0) await sleep(waits[i]);
    await writeLine(`${JSON.stringify(shifted[i])}\n`);
  }
}

if (isDirectRun()) {
  replayFixture().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    writeSync(2, `${message}\n`);
    process.exit(1);
  });
}
