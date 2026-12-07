import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseAliases } from "../src/aliases.js";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/sample.bashrc", import.meta.url));
const masterFile = fileURLToPath(new URL("../aliases.master", import.meta.url));

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function writePair(masterText, liveText) {
  const dir = mkdtempSync(join(tmpdir(), "alias-sync-"));
  const master = join(dir, "aliases.master");
  const live = join(dir, "live.aliases");
  const rc = join(dir, ".bashrc");
  writeFileSync(master, masterText);
  writeFileSync(live, liveText);
  writeFileSync(rc, "# leave this rc untouched\n");
  return { dir, master, live, rc };
}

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

test("an apostrophe in a comment does not swallow the next alias", () => {
  const text = [
    "alias cx='claude' # it's fine",
    "# it's a note",
    "alias cy='codex'",
    "alias hash='a # b'",
    "alias glued=foo#bar",
  ].join("\n");
  const aliases = parseAliases(text);
  assert.equal(aliases.cx, "claude");
  assert.equal(aliases.cy, "codex");
  assert.equal(aliases.hash, "a # b");
  assert.equal(aliases.glued, "foo#bar");
});

test("a backslash at the end of a hash comment does not hide the next alias", () => {
  const text = "# note \\\nalias cy='codex'\nalias cx='claude' # cont \\\nalias cz='kept'\n";
  const aliases = parseAliases(text);
  assert.equal(aliases.cy, "codex");
  assert.equal(aliases.cx, "claude");
  assert.equal(aliases.cz, "kept");
});

test("an unquoted backslash-newline continues the alias line", () => {
  const text = "alias cx=foo\\\nbar\nalias cy='codex'\nalias quoted='cla\\\nude'\n";
  const aliases = parseAliases(text);
  assert.equal(aliases.cx, "foobar");
  assert.equal(aliases.cy, "codex");
  assert.equal(aliases.quoted, "cla\\\nude");
});

test("double quotes drop a backslash only before bash special characters", () => {
  const text = [
    String.raw`alias color="\033[31m"`,
    String.raw`alias money="\$HOME"`,
    String.raw`alias tick="\`id\`"`,
    String.raw`alias say="quote \"hi\""`,
    String.raw`alias path="a\\b"`,
    String.raw`alias plain="\n \t"`,
    'alias joined="foo\\\nbar"',
    "alias ll=ls",
  ].join("\n");
  const aliases = parseAliases(text);
  assert.equal(aliases.color, "\\033[31m");
  assert.equal(aliases.money, "$HOME");
  assert.equal(aliases.tick, "`id`");
  assert.equal(aliases.say, 'quote "hi"');
  assert.equal(aliases.path, "a\\b");
  assert.equal(aliases.plain, "\\n \\t");
  assert.equal(aliases.joined, "foobar");
  assert.equal(aliases.ll, "ls");
});

test("aliases.master parses the seeded Omarchy set", () => {
  const aliases = parseAliases(readFileSync(masterFile, "utf8"));
  assert.equal(Object.keys(aliases).length, 27);
  assert.equal(aliases.cx, 'printf "\\033[2J\\033[3J\\033[H" && claude --permission-mode auto');
  assert.equal(aliases.cy, "codex --approve-for-me");
  assert.equal(aliases.ff, "fzf --preview 'bat --style=numbers --color=always {}'");
});

test("diff exits 0 when master and live match", () => {
  const { master, live } = writePair("alias cx='claude'\n", "alias cx='claude'\n");
  const r = spawnSync("node", [cli, "diff", "--master", master, "--live", live], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "in sync (1 aliases)\n");
});

test("diff exits 1 and reports missing, extra, and changed", () => {
  const { master, live } = writePair(
    "alias cx='claude'\nalias missing='echo gone'\n",
    "alias cx='claude --fast'\nalias extra='echo bonus'\n",
  );
  const r = spawnSync("node", [cli, "diff", "--master", master, "--live", live], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /drift: 1 missing, 1 extra, 1 changed/);
  assert.match(r.stdout, /missing \(in master, not live\):\n  missing/);
  assert.match(r.stdout, /extra \(in live, not master\):\n  extra/);
  assert.match(r.stdout, /changed:\n  cx\n    master: claude\n    live:   claude --fast/);
});

test("diff never writes rc files (checksum unchanged)", () => {
  const { master, live, rc } = writePair("alias cx='claude'\n", "alias cx='claude'\n");
  const before = sha256(rc);
  const r = spawnSync("node", [cli, "diff", "--master", master, "--live", live], {
    encoding: "utf8",
    cwd: join(rc, ".."),
  });
  assert.equal(r.status, 0);
  assert.equal(sha256(rc), before);
  assert.equal(readFileSync(rc, "utf8"), "# leave this rc untouched\n");
});

test("diff still does not write rc files when it reports drift", () => {
  const { master, live, rc } = writePair("alias cx='claude'\n", "alias cx='other'\n");
  const before = sha256(rc);
  const r = spawnSync("node", [cli, "diff", "--master", master, "--live", live], {
    encoding: "utf8",
    cwd: join(rc, ".."),
  });
  assert.equal(r.status, 1);
  assert.equal(sha256(rc), before);
});

test("diff exits 2 when the live file is missing or unreadable", () => {
  const missing = spawnSync("node", [cli, "diff", "--master", masterFile, "--live", "/tmp/alias-sync-live-does-not-exist"], {
    encoding: "utf8",
  });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /cannot read live file/);
  assert.equal(missing.stdout, "");

  const unreadable = spawnSync("node", [cli, "diff", "--master", masterFile, "--live", tmpdir()], {
    encoding: "utf8",
  });
  assert.equal(unreadable.status, 2);
  assert.match(unreadable.stderr, /cannot read live file/);
  assert.equal(unreadable.stdout, "");
});

test("diff exits 2 when the master file is missing", () => {
  const r = spawnSync("node", [cli, "diff", "--master", "/tmp/alias-sync-does-not-exist", "--live", fixture], {
    encoding: "utf8",
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read master file/);
});
