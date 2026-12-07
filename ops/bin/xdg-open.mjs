#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { constants } from "node:fs";
import {
  closeSync,
  linkSync,
  mkdirSync,
  renameSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { accessSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function runtimeDir() {
  return process.env.XDG_RUNTIME_DIR || "/tmp";
}

function timeoutMs() {
  const value = Number(process.env.TRACEFLEET_CDP_TIMEOUT_MS || 15000);
  return Number.isFinite(value) && value > 0 ? value : 15000;
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function endpoint() {
  if (process.env.TRACEFLEET_CDP_URL) return process.env.TRACEFLEET_CDP_URL.replace(/\/$/, "");
  const port = process.env.TRACEFLEET_CDP_PORT || "9322";
  return `http://127.0.0.1:${port}`;
}

function originOf(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const port = url.port || (url.protocol === "http:" ? "80" : "443");
  let host = url.hostname;
  if (host.includes(":") && !host.startsWith("[")) host = `[${host}]`;
  return `${url.protocol}//${host}:${port}`;
}

function isHttp(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function isExecutable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(names) {
  const dirs = (process.env.PATH || "").split(":");
  for (const name of names) {
    for (const dir of dirs) {
      if (!dir) continue;
      const cand = join(dir, name);
      if (isExecutable(cand)) return cand;
    }
  }
  return null;
}

function realpathOrSelf(path) {
  try {
    return resolve(path);
  } catch {
    return null;
  }
}

function sameFile(left, right) {
  try {
    const a = statSync(left);
    const b = statSync(right);
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    return realpathOrSelf(left) === realpathOrSelf(right);
  }
}

function realOpener() {
  const selfShim = join(here, "xdg-open");
  const selfScript = fileURLToPath(import.meta.url);
  const dirs = (process.env.PATH || "").split(":");
  for (const dir of dirs) {
    if (!dir) continue;
    const cand = join(dir, "xdg-open");
    if (!isExecutable(cand)) continue;
    if (sameFile(cand, selfShim) || sameFile(cand, selfScript)) continue;
    return cand;
  }
  const fallback = "/usr/bin/xdg-open";
  if (isExecutable(fallback) && !sameFile(fallback, selfShim) && !sameFile(fallback, selfScript)) {
    return fallback;
  }
  return null;
}

function passThrough(args) {
  const bin = realOpener();
  if (!bin) {
    console.error("xdg-open: real opener not found");
    process.exit(127);
  }
  const result = spawnSync(bin, args, { stdio: "inherit" });
  if (result.error) {
    console.error(`xdg-open: ${result.error.message}`);
    process.exit(127);
  }
  process.exit(result.status ?? 1);
}

function policyText() {
  const handoff = readFileSync(join(here, "../../HANDOFF.md"), "utf8");
  const lines = handoff.split("\n");
  const start = lines.indexOf("## Browser policy for noodle");
  if (start < 0) throw new Error("xdg-open: policy section missing from HANDOFF.md");
  let end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  if (end < 0) end = lines.length;
  return lines.slice(start, end).join("\n").replace(/\n+$/, "");
}

function removeMarkerDir() {
  rmSync(join(runtimeDir(), "tracefleet-browser"), { recursive: true, force: true });
}

function ownerState(lockPath) {
  let text;
  try {
    text = readFileSync(lockPath, "utf8").trim();
  } catch (err) {
    if (err.code === "ENOENT") return "dead";
    throw err;
  }
  if (!text) return "pending";
  const pid = Number(text);
  if (!Number.isInteger(pid) || pid <= 0) return "pending";
  try {
    process.kill(pid, 0);
    return "alive";
  } catch (err) {
    return err.code === "EPERM" ? "alive" : "dead";
  }
}

function tryCreate(lockPath) {
  const tmp = join(runtimeDir(), `tracefleet-xdg-open.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`);
  try {
    writeFileSync(tmp, `${process.pid}\n`, { flag: "wx" });
    linkSync(tmp, lockPath);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
    }
    if (err.code === "EEXIST") return null;
    throw err;
  }
  try {
    unlinkSync(tmp);
  } catch {
  }
  return openSync(lockPath, "r");
}

async function acquire(lockPath) {
  for (;;) {
    const created = tryCreate(lockPath);
    if (created) return created;
    if (ownerState(lockPath) === "dead") {
      const delay = Number(process.env.TRACEFLEET_LOCK_RECLAIM_DELAY_MS || 0);
      if (delay > 0) await sleep(delay);
      const takeover = `${lockPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
      try {
        renameSync(lockPath, takeover);
      } catch {
        continue;
      }
      try {
        unlinkSync(takeover);
      } catch {
      }
      continue;
    }
    await sleep(20);
  }
}

function releaseLock(lockPath, fd) {
  try {
    if (readFileSync(lockPath, "utf8").trim() === String(process.pid)) unlinkSync(lockPath);
  } catch {
  }
  try {
    closeSync(fd);
  } catch {
  }
}

async function withLock(fn) {
  mkdirSync(runtimeDir(), { recursive: true });
  const lockPath = join(runtimeDir(), "tracefleet-xdg-open.lock");
  const fd = await acquire(lockPath);
  try {
    return await fn();
  } finally {
    releaseLock(lockPath, fd);
  }
}

async function isUp(base) {
  try {
    const response = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function readJson(response, label) {
  if (!response.ok) throw new Error(`xdg-open: ${label} failed (${response.status})`);
  const text = await response.text();
  if (!text) return null;
  return JSON.parse(text);
}

async function listPages(base) {
  const list = await readJson(await fetch(`${base}/json/list`), "/json/list");
  return (Array.isArray(list) ? list : []).filter((page) => page.type === "page");
}

function messageText(data) {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString();
  return String(data);
}

function cdpCall(wsUrl, method, params, tolerateClose) {
  return new Promise((resolvePromise, reject) => {
    const ws = new WebSocket(wsUrl);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      ws.close();
      reject(new Error(`xdg-open: ${method} timed out`));
    }, timeoutMs());
    const succeed = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ws.close();
      resolvePromise(result ?? {});
    };
    const fail = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ws.close();
      reject(err);
    };
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, method, params: params ?? {} }));
    });
    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(messageText(event.data));
      } catch {
        return;
      }
      if (msg.id !== 1) return;
      if (msg.error) fail(new Error(msg.error.message || `xdg-open: ${method} failed`));
      else succeed(msg.result);
    });
    ws.addEventListener("error", () => {
      if (tolerateClose) succeed();
      else fail(new Error(`xdg-open: ${method} socket error`));
    });
    ws.addEventListener("close", () => {
      if (tolerateClose) succeed();
    });
  });
}

function findChrome() {
  return findOnPath(["google-chrome-stable", "google-chrome"]);
}

async function ensureRunning(base, url) {
  if (process.env.TRACEFLEET_CDP_URL) {
    if (!(await isUp(base))) throw new Error(`xdg-open: debugging endpoint is not up at ${base}`);
    return false;
  }
  if (await isUp(base)) return false;
  const bin = findChrome();
  if (!bin) throw new Error("xdg-open: google-chrome-stable or google-chrome not found on PATH");
  const profile = process.env.TRACEFLEET_BROWSER_PROFILE
    || join(homedir(), ".local/state/tracefleet/chrome-profile");
  mkdirSync(profile, { recursive: true });
  const port = new URL(base).port || "9322";
  const child = spawn(bin, [
    `--user-data-dir=${profile}`,
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    url,
  ], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
  const deadline = Date.now() + timeoutMs();
  while (Date.now() < deadline) {
    if (await isUp(base)) return true;
    await sleep(100);
  }
  throw new Error(`xdg-open: Chrome did not open ${base}`);
}

function isStartupUrl(value) {
  if (!value) return false;
  return value === "about:blank"
    || value.startsWith("chrome://newtab")
    || value.startsWith("chrome://new-tab-page");
}

async function closePage(base, page) {
  const response = await fetch(`${base}/json/close/${encodeURIComponent(page.id)}`);
  if (!response.ok) throw new Error(`xdg-open: close ${page.id} failed (${response.status})`);
}

function newTabUrl(base, url) {
  return `${base}/json/new?${encodeURIComponent(url)}`;
}

async function closeStartupTabs(base, protectId) {
  const pages = await listPages(base);
  for (const page of pages) {
    if (protectId && page.id === protectId) continue;
    if (isStartupUrl(page.url)) await closePage(base, page);
  }
}

async function openUrl(url) {
  const base = endpoint();
  const origin = originOf(url);
  if (!origin) throw new Error("xdg-open: not an http(s) url");
  const launched = await ensureRunning(base, url);
  let pages = await listPages(base);
  if (launched) {
    const deadline = Date.now() + Math.min(timeoutMs(), 5000);
    while (!pages.some((page) => originOf(page.url) === origin) && Date.now() < deadline) {
      await sleep(100);
      pages = await listPages(base);
    }
  }
  const existing = pages.find((page) => originOf(page.url) === origin);
  let protectId = existing?.id;
  if (existing) {
    if (!existing.webSocketDebuggerUrl) throw new Error("xdg-open: tab has no webSocketDebuggerUrl");
    await cdpCall(existing.webSocketDebuggerUrl, "Page.navigate", { url }, false);
    const activated = await fetch(`${base}/json/activate/${encodeURIComponent(existing.id)}`);
    if (!activated.ok) throw new Error(`xdg-open: activate failed (${activated.status})`);
  } else {
    const created = await fetch(newTabUrl(base, url), { method: "PUT" });
    if (!created.ok) throw new Error(`xdg-open: /json/new failed (${created.status})`);
    const body = await created.json().catch(() => null);
    protectId = body && body.id;
  }
  await closeStartupTabs(base, protectId);
}

async function browserClose(base) {
  const version = await readJson(await fetch(`${base}/json/version`), "/json/version");
  if (!version?.webSocketDebuggerUrl) throw new Error("xdg-open: /json/version has no webSocketDebuggerUrl");
  await cdpCall(version.webSocketDebuggerUrl, "Browser.close", {}, true);
}

async function closeMatching(origin) {
  const base = endpoint();
  if (!(await isUp(base))) return;
  const pages = await listPages(base);
  for (const page of pages) {
    if (origin && originOf(page.url) !== origin) continue;
    await closePage(base, page);
  }
  const left = await listPages(base);
  if (left.length === 0) await browserClose(base);
}

async function status() {
  const base = endpoint();
  if (!(await isUp(base))) return;
  const seen = new Set();
  for (const page of await listPages(base)) {
    const origin = originOf(page.url);
    if (!origin || seen.has(origin)) continue;
    seen.add(origin);
    console.log(origin);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--help" || args[0] === "-h") {
    console.log(policyText());
    return;
  }
  removeMarkerDir();
  if (args[0] === "--status") {
    await withLock(status);
    return;
  }
  if (args[0] === "--close-all") {
    await withLock(() => closeMatching(null));
    return;
  }
  if (args[0] === "--close") {
    const origin = originOf(args[1] || "");
    if (!origin) {
      console.error("xdg-open: --close needs an http(s) url or origin");
      process.exit(2);
    }
    await withLock(() => closeMatching(origin));
    return;
  }
  if (args.length === 0 || !isHttp(args[0])) {
    passThrough(args);
  }
  await withLock(() => openUrl(args[0]));
}

function forLog(value) {
  return String(value).replace(/[\u0000-\u001F\u007F]/g, " ");
}

main().catch((err) => {
  const message = forLog(err && err.message ? err.message : err);
  console.error(message.startsWith("xdg-open:") ? message : `xdg-open: ${message}`);
  process.exit(1);
});
