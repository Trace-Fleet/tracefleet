import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const prove = fileURLToPath(new URL("../../../.agents/skills/verify-alias-sync/scripts/prove.sh", import.meta.url));

function runProve(args, evid) {
  return spawnSync("bash", [prove, ...args], {
    env: { ...process.env, EVID: evid },
    encoding: "utf8",
  });
}

test("prove.sh records a seeded alias change and rejects a report that omits it", () => {
  const evid = mkdtempSync(join(tmpdir(), "alias-sync-prove-"));
  const run = runProve([], evid);
  const breakOut = readFileSync(join(evid, "break.out"), "utf8");
  const seed = readFileSync(join(evid, "break.seed"), "utf8").trim();
  assert.match(breakOut, /^drift: 0 missing, 0 extra, [0-9]+ changed$/m);
  assert.match(breakOut, new RegExp(`^changed:\\n  ${seed}$`, "m"));
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const summary = readFileSync(join(evid, "summary.txt"), "utf8");
  assert.match(summary, /^PASS sync$/m);
  assert.match(summary, /^PASS break$/m);
  assert.match(summary, /^PASS live_io$/m);

  const accepted = runProve(["--check", "break"], evid);
  assert.equal(accepted.status, 0, accepted.stderr);

  const tampered = breakOut.replace(new RegExp(`^  ${seed}$`, "m"), "  other");
  writeFileSync(join(evid, "break.out"), tampered);
  const rejected = runProve(["--check", "break"], evid);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, new RegExp(`break check: report does not name ${seed}`));
  assert.equal(readFileSync(join(evid, "break.out"), "utf8"), tampered);
});

function rejectBreak(report) {
  const evid = mkdtempSync(join(tmpdir(), "alias-sync-prove-"));
  const seed = "__prove_break";
  writeFileSync(join(evid, "break.exit"), "1\n");
  writeFileSync(join(evid, "break.seed"), `${seed}\n`);
  writeFileSync(join(evid, "break.out"), report);
  const rejected = runProve(["--check", "break"], evid);
  assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
  assert.match(rejected.stderr, new RegExp(`break check: report does not name ${seed}`));
  assert.equal(readFileSync(join(evid, "break.out"), "utf8"), report);
}

test("break check rejects a seed listed under missing when the summary counts are zero", () => {
  rejectBreak(
    [
      "drift: 0 missing, 0 extra, 1 changed",
      "",
      "missing (in master, not live):",
      "  __prove_break",
      "",
      "changed:",
      "  other",
      "    master: a",
      "    live:   b",
      "",
    ].join("\n"),
  );
});

test("break check rejects a summary that is not zero missing and zero extra", () => {
  rejectBreak(
    [
      "drift: 1 missing, 0 extra, 1 changed",
      "",
      "changed:",
      "  __prove_break",
      "    master: changed",
      "    live:   same",
      "",
    ].join("\n"),
  );
});
