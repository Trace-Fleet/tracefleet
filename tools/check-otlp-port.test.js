import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FORBIDDEN_PORT } from "./check-otlp-port.js";

const checker = fileURLToPath(new URL("./check-otlp-port.js", import.meta.url));

function run(args) {
  return spawnSync(process.execPath, [checker, ...args], { encoding: "utf8" });
}

test("the repo does not bind or post to the other project's collector port", () => {
  const result = run([]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^PASS otlp port check \(\d+ files\)\n$/);
});

test("a planted bind fails and names Tempo intake", () => {
  const dir = mkdtempSync(join(tmpdir(), "tracefleet-otlp-port-"));
  try {
    const file = join(dir, "bad.mjs");
    writeFileSync(file, `server.listen(${FORBIDDEN_PORT}, "127.0.0.1")\n`);
    const result = run([file]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /127\.0\.0\.1:4319/);
    assert.match(result.stderr, new RegExp(`Do not bind or post to ${FORBIDDEN_PORT}`));
    assert.match(result.stderr, /bad\.mjs:1:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a longer number that only contains those digits is allowed", () => {
  const dir = mkdtempSync(join(tmpdir(), "tracefleet-otlp-port-"));
  try {
    const file = join(dir, "ok.mjs");
    writeFileSync(file, `const n = ${FORBIDDEN_PORT}0;\n`);
    const result = run([file]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
