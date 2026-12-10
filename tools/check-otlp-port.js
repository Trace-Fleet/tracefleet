import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const FORBIDDEN_PORT = Number("43" + "18");
const TOKEN = String(FORBIDDEN_PORT);
export const PORT_FIX =
  `Port ${TOKEN} belongs to another project's collector. Tracefleet Tempo OTLP intake is 127.0.0.1:4319. Do not bind or post to ${TOKEN}.`;

const SKIP_DIRS = new Set([".git", "node_modules", ".potetos"]);

function hasToken(line) {
  let from = 0;
  while (from <= line.length - TOKEN.length) {
    const at = line.indexOf(TOKEN, from);
    if (at < 0) return false;
    const before = at > 0 ? line[at - 1] : "";
    const after = line[at + TOKEN.length] ?? "";
    if (!isDigit(before) && !isDigit(after)) return true;
    from = at + 1;
  }
  return false;
}

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

export function scanFile(file) {
  let buf;
  try {
    buf = readFileSync(file);
  } catch {
    return [];
  }
  if (buf.includes(0)) return [];
  const lines = buf.toString("utf8").split("\n");
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (hasToken(lines[i])) hits.push(i + 1);
  }
  return hits;
}

function walk(dir, files) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  }
}

export function collect(target) {
  const st = statSync(target);
  if (st.isFile()) return [target];
  const files = [];
  walk(target, files);
  return files;
}

export function scanTarget(target, root) {
  const findings = [];
  for (const file of collect(target)) {
    const rel = relative(root, file);
    const label = rel.startsWith("..") || rel === "" ? file : rel.split(sep).join("/");
    for (const line of scanFile(file)) {
      findings.push(`${label}:${line}: ${PORT_FIX}`);
    }
  }
  return findings;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export function repoRoot() {
  return fileURLToPath(new URL("..", import.meta.url));
}

if (isDirectRun()) {
  const root = repoRoot();
  const targets = process.argv.slice(2);
  const list = targets.length ? targets : [root];
  const findings = [];
  let files = 0;
  for (const target of list) {
    files += collect(target).length;
    findings.push(...scanTarget(target, root));
  }
  if (findings.length) {
    console.error(findings.join("\n"));
    process.exit(1);
  }
  console.log(`PASS otlp port check (${files} files)`);
}
