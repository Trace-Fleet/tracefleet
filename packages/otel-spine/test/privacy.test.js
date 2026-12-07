import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

function repoRoot() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    const marker = join(dir, "pnpm-workspace.yaml");
    try {
      if (statSync(marker).isFile()) return dir;
    } catch {
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
      continue;
    }
    break;
  }
  throw new Error("repo root not found");
}

function gitFiles(root, args) {
  const out = execFileSync("git", args, { cwd: root });
  return out.toString("utf8").split("\0").filter(Boolean);
}

test("committed files keep identity attributes and email addresses out", () => {
  const root = repoRoot();
  const files = new Set([
    ...gitFiles(root, ["ls-files", "-z"]),
    ...gitFiles(root, ["ls-files", "-z", "--others", "--exclude-standard"]),
  ]);
  const needles = [
    ["user", "email"].join("."),
    ["team", "id"].join("."),
    ["user", "id"].join("."),
  ];
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  const hits = [];
  for (const file of files) {
    const abs = join(root, file);
    let bytes;
    try {
      bytes = readFileSync(abs);
    } catch {
      continue;
    }
    const text = bytes.toString("utf8");
    if (needles.some((needle) => text.includes(needle))) hits.push(`${file}: identity attribute`);
    if (email.test(text)) hits.push(`${file}: email address`);
  }
  assert.deepEqual(hits, []);
});
