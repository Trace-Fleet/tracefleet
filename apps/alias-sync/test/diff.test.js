import { test } from "node:test";
import assert from "node:assert/strict";
import { diffAliases, formatDiff } from "../src/diff.js";

test("diffAliases reports in-sync maps", () => {
  const report = diffAliases({ cx: "claude" }, { cx: "claude" });
  assert.equal(report.inSync, true);
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.extra, []);
  assert.deepEqual(report.changed, []);
  assert.equal(report.count, 1);
  assert.equal(formatDiff(report), "in sync (1 aliases)");
});

test("diffAliases reports missing, extra, and changed", () => {
  const report = diffAliases(
    { cx: "claude", cy: "codex --approve-for-me", ll: "ls" },
    { cx: "claude --permission-mode auto", cy: "codex --approve-for-me", ff: "fzf" },
  );
  assert.equal(report.inSync, false);
  assert.deepEqual(report.missing, ["ll"]);
  assert.deepEqual(report.extra, ["ff"]);
  assert.deepEqual(report.changed, [
    { name: "cx", master: "claude", live: "claude --permission-mode auto" },
  ]);
  const text = formatDiff(report);
  assert.match(text, /^drift: 1 missing, 1 extra, 1 changed$/m);
  assert.match(text, /missing \(in master, not live\):\n  ll/);
  assert.match(text, /extra \(in live, not master\):\n  ff/);
  assert.match(text, /changed:\n  cx\n    master: claude\n    live:   claude --permission-mode auto/);
});

test("diffAliases treats empty maps as in sync", () => {
  const report = diffAliases({}, {});
  assert.equal(report.inSync, true);
  assert.equal(formatDiff(report), "in sync (0 aliases)");
});
