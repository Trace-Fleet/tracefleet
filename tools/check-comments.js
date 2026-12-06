import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["apps", "packages", "tools", "adapters", ".claude/hooks", "ops"];
const COMMENT_FIX =
  "Comment found: encode this as a lint rule, a test, a type, or a clearer name; delete workarounds instead of explaining them.";
const DEAD_FIX =
  "Commented-out code: delete it. An old workaround left in a comment tells the next agent to repeat it.";
const DIRECTIVE_FIX =
  "Directive needs a reason that names the constraint; delete it and fix the warning otherwise.";

const CODE_START =
  /^(?:const|let|var|function|return|if|for|while|class|import|export|else|switch|await|async|echo|printf|local|set|export|cd|rm|cp|mv|grep|sed|awk|fi|done|esac|exit|case)\b|^[\[{]|^[A-Za-z_$][\w$.]*\s*(?:=|\()/;

function isLicense(body, lineNo) {
  if (lineNo > 20) return false;
  return /copyright|\bSPDX-License-Identifier\b|licensed under/i.test(body);
}

function directiveStatus(body) {
  const text = body.trim();
  if (/^shellcheck\s+disable=/.test(text)) {
    return /^\s*shellcheck\s+disable=\S+\s+#\s+\S/.test(body) ? "allow" : "bare";
  }
  if (/^eslint-disable/.test(text)) {
    return /--\s+\S/.test(text) ? "allow" : "bare";
  }
  if (/^@ts-(?:expect-error|ignore|nocheck)\b/.test(text)) {
    return /^@ts-(?:expect-error|ignore)\s+\S/.test(text) ? "allow" : "bare";
  }
  return null;
}

function isCommentedOutCode(body) {
  const text = body.trim().replace(/^\*\s?/, "");
  if (!text || text.startsWith("*")) return false;
  return CODE_START.test(text);
}

function messageFor(body, lineNo) {
  if (isLicense(body, lineNo)) return null;
  const directive = directiveStatus(body);
  if (directive === "allow") return null;
  if (directive === "bare") return DIRECTIVE_FIX;
  if (isCommentedOutCode(body)) return DEAD_FIX;
  return COMMENT_FIX;
}

function readHeredoc(line, i) {
  let j = i + 2;
  if (line[j] === "-") j += 1;
  while (j < line.length && /\s/.test(line[j])) j += 1;
  if (j >= line.length) return null;
  if (line[j] === "'" || line[j] === '"') {
    const quote = line[j];
    const end = line.indexOf(quote, j + 1);
    if (end < 0) return null;
    return { word: line.slice(j + 1, end), end: end + 1 };
  }
  const match = /^[A-Za-z0-9_]+/.exec(line.slice(j));
  if (!match) return null;
  return { word: match[0], end: j + match[0].length };
}

function shellComments(text) {
  const lines = text.split("\n");
  const found = [];
  let quote = null;
  let heredoc = null;
  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li];
    if (heredoc && quote === null) {
      if (line.trim() === heredoc) heredoc = null;
      continue;
    }
    let i = 0;
    let commentAt = -1;
    while (i < line.length) {
      const ch = line[i];
      if (quote === "'") {
        if (ch === "'") quote = null;
        i += 1;
        continue;
      }
      if (quote === '"') {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === '"') quote = null;
        i += 1;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "<" && line[i + 1] === "<") {
        const marker = readHeredoc(line, i);
        if (marker) {
          heredoc = marker.word;
          i = marker.end;
          continue;
        }
      }
      if (ch === "$" && line[i + 1] === "{") {
        i += 2;
        let depth = 1;
        while (i < line.length && depth > 0) {
          if (line[i] === "{") depth += 1;
          else if (line[i] === "}") depth -= 1;
          i += 1;
        }
        continue;
      }
      if (ch === "$") {
        i += 2;
        continue;
      }
      if (ch === "#") {
        commentAt = i;
        break;
      }
      i += 1;
    }
    if (commentAt >= 0) found.push({ line: li + 1, body: line.slice(commentAt + 1), raw: line });
  }
  return found;
}

function jsComments(text) {
  const found = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === "\n") line += 1;
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      const start = line;
      i += 2;
      const bodyStart = i;
      while (i < text.length && text[i] !== "\n") i += 1;
      found.push({ line: start, body: text.slice(bodyStart, i), raw: text.slice(bodyStart, i) });
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const start = line;
      i += 2;
      const bodyStart = i;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") line += 1;
        i += 1;
      }
      found.push({ line: start, body: text.slice(bodyStart, i), raw: text.slice(bodyStart, i) });
      if (text[i] === "*") i += 2;
      continue;
    }
    i += 1;
  }
  return found;
}

function languageOf(file, text) {
  if (file.endsWith(".md") || file.endsWith(".lock") || file.endsWith("-lock.yaml")) return null;
  if (/\.(js|mjs|cjs|ts|tsx)$/.test(file)) return "js";
  if (file.endsWith(".sh") || file.endsWith(".service") || text.startsWith("#!")) return "shell";
  return null;
}

function scanFile(file) {
  const text = readFileSync(file, "utf8");
  const language = languageOf(file, text);
  if (!language) return [];
  const comments = language === "js" ? jsComments(text) : shellComments(text);
  const byLine = new Map(comments.map((comment) => [comment.line, comment]));
  const lines = text.split("\n");
  let prereq = false;
  let seenCode = false;
  const bootstrap = file.split("\\").join("/").endsWith("tools/bootstrap.sh");
  const findings = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const comment = byLine.get(i + 1);
    if (!comment) {
      if (line.trim() !== "") seenCode = true;
      if (seenCode) prereq = false;
      continue;
    }
    if (line.startsWith("#!")) continue;
    if (bootstrap && !seenCode && comment.body.trim() === "PREREQUISITES") {
      prereq = true;
      continue;
    }
    if (bootstrap && prereq && !seenCode) continue;
    const message = messageFor(comment.body, comment.line);
    if (message) findings.push(`${file}:${comment.line}: ${message}`);
  }
  return findings;
}

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "pnpm-lock.yaml") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

function collect(args) {
  if (args.length) return args;
  const files = [];
  for (const root of ROOTS) {
    try {
      if (statSync(root).isDirectory()) walk(root, files);
    } catch {
      continue;
    }
  }
  return files;
}

const findings = [];
for (const file of collect(process.argv.slice(2))) {
  findings.push(...scanFile(file));
}
if (findings.length) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log(`PASS comment check (${collect(process.argv.slice(2)).length} files)`);
