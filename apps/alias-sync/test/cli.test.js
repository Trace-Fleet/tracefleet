import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/sample.bashrc", import.meta.url));

test("hello prints a greeting", () => {
  assert.equal(execFileSync("node", [cli, "hello"], { encoding: "utf8" }), "hello from alias-sync\n");
});

test("list prints aliases from an rc file as JSON", () => {
  const out = JSON.parse(execFileSync("node", [cli, "list", fixture], { encoding: "utf8" }));
  assert.deepEqual(out, {
    cx: "claude --permission-mode auto",
    cy: "codex --approve-for-me",
    ll: "ls",
    ff: "fzf --preview 'bat --style=numbers {}'",
  });
});

test("unknown command exits 2 with usage", () => {
  const r = spawnSync("node", [cli, "nope"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: alias-sync/);
});
