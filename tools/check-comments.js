import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOTS = ["apps", "packages", "tools", "adapters", ".claude/hooks", ".cursor", "ops"];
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
  if (/^nosem(?:grep)?\b/.test(text)) {
    return /^[ \t]*nosemgrep: [\w.-]+ -- \S.*\r?$/.test(body) ? "allow" : "bare";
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

const EXPR_WORDS = new Set([
  "return", "case", "throw", "else", "do", "typeof", "void", "delete",
  "yield", "await", "in", "of", "instanceof", "new",
]);

function bump(state, count) {
  for (let n = 0; n < count; n += 1) {
    if (state.text[state.i + n] === "\n") state.line += 1;
  }
  state.i += count;
}

function readHeredocWord(text, i) {
  let j = i + 2;
  if (text[j] === "-") j += 1;
  while (j < text.length && /[ \t]/.test(text[j])) j += 1;
  if (j >= text.length || text[j] === "\n") return null;
  if (text[j] === "'" || text[j] === '"') {
    const quote = text[j];
    const end = text.indexOf(quote, j + 1);
    if (end < 0) return null;
    return { word: text.slice(j + 1, end), end: end + 1 };
  }
  const match = /^[A-Za-z0-9_]+/.exec(text.slice(j));
  if (!match) return null;
  return { word: match[0], end: j + match[0].length };
}

function atWordStart(state, i) {
  if (i === 0) return true;
  const prev = state.text[i - 1];
  if (prev === ")" && state.substCloses && state.substCloses.has(i - 1)) return false;
  return /[\s;|&()<>]/.test(prev);
}

function pushComment(state, start, bodyStart, bodyEnd) {
  const body = state.text.slice(bodyStart, bodyEnd);
  state.comments.push({ line: start, body, raw: body });
}

function skipParam(state) {
  let depth = 1;
  let quote = null;
  state.i += 1;
  while (state.i < state.text.length && depth > 0) {
    const ch = state.text[state.i];
    if (ch === "\n") state.line += 1;
    if (quote === "'") {
      if (ch === "'") quote = null;
      state.i += 1;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") {
        bump(state, 2);
        continue;
      }
      if (ch === '"') quote = null;
      state.i += 1;
      continue;
    }
    if (quote) {
      state.i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      state.i += 1;
      continue;
    }
    if (ch === "`") {
      state.i += 1;
      scanShellRegion(state, "`");
      continue;
    }
    if (ch === "$") {
      scanDollar(state, false);
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    state.i += 1;
  }
}

function scanAnsi(state) {
  state.i += 2;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (ch === "\n") state.line += 1;
    if (ch === "'") {
      state.i += 1;
      return;
    }
    state.i += 1;
  }
}

function scanSquote(state) {
  state.i += 1;
  while (state.i < state.text.length && state.text[state.i] !== "'") {
    if (state.text[state.i] === "\n") state.line += 1;
    state.i += 1;
  }
  if (state.i < state.text.length) state.i += 1;
}

function scanArith(state) {
  let depth = 0;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\n") {
      state.line += 1;
      state.i += 1;
      continue;
    }
    if (ch === "$" && state.text[state.i + 1] === "(") {
      state.i += 2;
      if (state.text[state.i] === "(") {
        state.i += 1;
        scanArith(state);
      } else {
        scanShellRegion(state, ")");
      }
      continue;
    }
    if (ch === "(") {
      depth += 1;
      state.i += 1;
      continue;
    }
    if (ch === ")") {
      if (depth > 0) {
        depth -= 1;
        state.i += 1;
        continue;
      }
      if (state.text[state.i + 1] === ")") state.i += 2;
      else state.i += 1;
      return;
    }
    if (ch === "'" || ch === '"') {
      if (ch === "'") scanSquote(state);
      else scanDquote(state);
      continue;
    }
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    state.i += 1;
  }
}

function scanDquote(state) {
  state.i += 1;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\n") {
      state.line += 1;
      state.i += 1;
      continue;
    }
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (ch === '"') {
      state.i += 1;
      return;
    }
    if (ch === "`") {
      state.i += 1;
      scanShellRegion(state, "`");
      continue;
    }
    if (ch === "$") {
      scanDollar(state, true);
      continue;
    }
    state.i += 1;
  }
}

function scanDollar(state, inDouble) {
  const next = state.text[state.i + 1];
  if (next === "(") {
    state.i += 2;
    if (state.text[state.i] === "(") {
      state.i += 1;
      scanArith(state);
      if (!state.substCloses) state.substCloses = new Set();
      state.substCloses.add(state.i - 1);
    } else {
      scanShellRegion(state, ")");
    }
    return;
  }
  if (next === "{") {
    state.i += 1;
    skipParam(state);
    return;
  }
  if (!inDouble && next === "'") {
    scanAnsi(state);
    return;
  }
  state.i += next ? 2 : 1;
}

function consumeHeredocBodies(state, words) {
  for (const word of words) {
    while (state.i < state.text.length) {
      const nl = state.text.indexOf("\n", state.i);
      const row = state.text.slice(state.i, nl < 0 ? state.text.length : nl);
      state.line += 1;
      state.i = nl < 0 ? state.text.length : nl + 1;
      if (row.trim() === word) break;
    }
  }
}

function readBareWord(state) {
  const start = state.i;
  state.i += 1;
  while (/[A-Za-z0-9_]/.test(state.text[state.i] || "")) state.i += 1;
  return state.text.slice(start, state.i);
}

function isAssignment(state) {
  let j = state.i;
  if (!/[A-Za-z_]/.test(state.text[j] || "")) return false;
  j += 1;
  while (/[A-Za-z0-9_]/.test(state.text[j] || "")) j += 1;
  return state.text[j] === "=";
}

function consumeAssignment(state) {
  while (/[A-Za-z0-9_]/.test(state.text[state.i] || "")) state.i += 1;
  state.i += 1;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "'" || ch === '"') {
      if (ch === "'") scanSquote(state);
      else scanDquote(state);
      continue;
    }
    if (ch === "$") {
      scanDollar(state, false);
      continue;
    }
    if (ch === "`") {
      state.i += 1;
      scanShellRegion(state, "`");
      continue;
    }
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (/[\s;|&()<>#]/.test(ch) || ch === "\n") break;
    state.i += 1;
  }
}

const COMMAND_INTRODUCERS = new Set([
  "if", "then", "elif", "else", "do", "while", "until", "time", "coproc",
]);

function scanShellRegion(state, closer) {
  const pending = [];
  let paren = 0;
  let caseDepth = 0;
  let commandPos = true;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\n") {
      state.line += 1;
      state.i += 1;
      if (pending.length) {
        const words = pending.splice(0, pending.length);
        consumeHeredocBodies(state, words);
      }
      commandPos = true;
      continue;
    }
    if (ch === "(" && state.text[state.i + 1] === "(") {
      state.i += 2;
      scanArith(state);
      continue;
    }
    if (ch === "(") {
      paren += 1;
      commandPos = true;
      state.i += 1;
      continue;
    }
    if (ch === ")") {
      if (paren > 0) {
        paren -= 1;
        state.i += 1;
        if (paren === 0) commandPos = true;
        continue;
      }
      if (caseDepth > 0) {
        state.i += 1;
        commandPos = true;
        continue;
      }
      if (closer === ")") {
        state.i += 1;
        if (!state.substCloses) state.substCloses = new Set();
        state.substCloses.add(state.i - 1);
        return;
      }
    }
    if (closer === "`" && ch === "`" && state.text[state.i - 1] !== "\\") {
      state.i += 1;
      return;
    }
    if (commandPos && !/[\sA-Za-z_;&|{}()<>!#]/.test(ch)) commandPos = false;
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (ch === "'") {
      scanSquote(state);
      continue;
    }
    if (ch === '"') {
      scanDquote(state);
      continue;
    }
    if (ch === "`" && closer !== "`") {
      state.i += 1;
      scanShellRegion(state, "`");
      continue;
    }
    if (ch === "$") {
      scanDollar(state, false);
      continue;
    }
    if (ch === "<" && state.text[state.i + 1] === "<") {
      const marker = readHeredocWord(state.text, state.i);
      if (marker) {
        pending.push(marker.word);
        state.i = marker.end;
        continue;
      }
    }
    if (ch === ";" || ch === "&" || ch === "|" || ch === "{") {
      commandPos = true;
      state.i += 1;
      continue;
    }
    if (ch === "#" && atWordStart(state, state.i)) {
      const start = state.line;
      const bodyStart = state.i + 1;
      state.i += 1;
      while (state.i < state.text.length && state.text[state.i] !== "\n") state.i += 1;
      pushComment(state, start, bodyStart, state.i);
      continue;
    }
    if (/[A-Za-z_]/.test(ch) && atWordStart(state, state.i)) {
      if (commandPos && isAssignment(state)) {
        consumeAssignment(state);
        continue;
      }
      const word = readBareWord(state);
      if (commandPos && word === "case") caseDepth += 1;
      else if (commandPos && word === "esac" && caseDepth > 0) caseDepth -= 1;
      if (commandPos) commandPos = COMMAND_INTRODUCERS.has(word);
      continue;
    }
    state.i += 1;
  }
}

export function shellComments(text) {
  const state = { text, i: 0, line: 1, comments: [], substCloses: new Set() };
  scanShellRegion(state, null);
  return state.comments;
}

function consumeJsString(state, quote) {
  state.i += 1;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\n") state.line += 1;
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (ch === quote) {
      state.i += 1;
      return;
    }
    state.i += 1;
  }
}

function consumeJsLineComment(state) {
  const start = state.line;
  const bodyStart = state.i + 2;
  state.i += 2;
  while (state.i < state.text.length && state.text[state.i] !== "\n") state.i += 1;
  pushComment(state, start, bodyStart, state.i);
}

function consumeJsBlockComment(state) {
  const start = state.line;
  const bodyStart = state.i + 2;
  state.i += 2;
  while (state.i < state.text.length && !(state.text[state.i] === "*" && state.text[state.i + 1] === "/")) {
    if (state.text[state.i] === "\n") state.line += 1;
    state.i += 1;
  }
  pushComment(state, start, bodyStart, state.i);
  if (state.text[state.i] === "*") state.i += 2;
}

function consumeRegex(state) {
  state.i += 1;
  let cls = false;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\n") state.line += 1;
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (!cls && ch === "[") {
      cls = true;
      state.i += 1;
      if (state.text[state.i] === "]") state.i += 1;
      continue;
    }
    if (cls && ch === "]") {
      cls = false;
      state.i += 1;
      continue;
    }
    if (!cls && ch === "/") {
      state.i += 1;
      while (/[a-z]/i.test(state.text[state.i] || "")) state.i += 1;
      return;
    }
    state.i += 1;
  }
}

function consumeTemplate(state) {
  state.i += 1;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\\") {
      bump(state, 2);
      continue;
    }
    if (ch === "`") {
      state.i += 1;
      return;
    }
    if (ch === "$" && state.text[state.i + 1] === "{") {
      state.i += 2;
      state.canRegex = true;
      scanJsCode(state, true);
      continue;
    }
    if (ch === "\n") state.line += 1;
    state.i += 1;
  }
}

function scanJsCode(state, stopOnBrace) {
  let braces = 0;
  while (state.i < state.text.length) {
    const ch = state.text[state.i];
    if (ch === "\n" || ch === " " || ch === "\t" || ch === "\r" || ch === "\f") {
      if (ch === "\n") state.line += 1;
      state.i += 1;
      continue;
    }
    if (stopOnBrace && ch === "}" && braces === 0) {
      state.i += 1;
      return;
    }
    if (ch === "/" && state.text[state.i + 1] === "/") {
      consumeJsLineComment(state);
      state.canRegex = true;
      continue;
    }
    if (ch === "/" && state.text[state.i + 1] === "*") {
      consumeJsBlockComment(state);
      continue;
    }
    if (ch === "/" && state.canRegex) {
      consumeRegex(state);
      state.canRegex = false;
      continue;
    }
    if (ch === "/") {
      state.i += 1;
      state.canRegex = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      consumeJsString(state, ch);
      state.canRegex = false;
      continue;
    }
    if (ch === "`") {
      consumeTemplate(state);
      state.canRegex = false;
      continue;
    }
    if (ch === "." && /[0-9]/.test(state.text[state.i + 1] || "") && state.canRegex) {
      state.i += 1;
      while (/[0-9]/.test(state.text[state.i] || "")) state.i += 1;
      state.canRegex = false;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      state.i += 1;
      while (/[0-9a-fxoA-FXO._]/.test(state.text[state.i] || "")) state.i += 1;
      state.canRegex = false;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = state.i;
      state.i += 1;
      while (/[A-Za-z0-9_$]/.test(state.text[state.i] || "")) state.i += 1;
      state.canRegex = EXPR_WORDS.has(state.text.slice(start, state.i));
      continue;
    }
    if (ch === "{") {
      braces += 1;
      state.i += 1;
      state.canRegex = true;
      continue;
    }
    if (ch === "}") {
      if (braces > 0) braces -= 1;
      state.i += 1;
      state.canRegex = true;
      continue;
    }
    if ("([,;:?~".includes(ch)) {
      state.i += 1;
      state.canRegex = true;
      continue;
    }
    if (")".includes(ch) || "]".includes(ch)) {
      state.i += 1;
      state.canRegex = false;
      continue;
    }
    if ((ch === "+" || ch === "-") && state.text[state.i + 1] === ch) {
      state.i += 2;
      state.canRegex = false;
      continue;
    }
    if ("=<>!&|+-*%^".includes(ch)) {
      state.i += 1;
      state.canRegex = true;
      continue;
    }
    state.i += 1;
    state.canRegex = false;
  }
}

export function jsComments(text) {
  const state = { text, i: 0, line: 1, comments: [], canRegex: true };
  scanJsCode(state, false);
  return state.comments;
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

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const findings = [];
  const files = collect(process.argv.slice(2));
  for (const file of files) findings.push(...scanFile(file));
  if (findings.length) {
    console.error(findings.join("\n"));
    process.exit(1);
  }
  console.log(`PASS comment check (${files.length} files)`);
}
