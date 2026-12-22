import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { PALETTES, STORAGE_KEY } from "../../demo/accessibility.mjs";
import { accessibilityModule, livePage } from "../../demo/live-server.mjs";

const BROWSERS = ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"];
const RUN_A = "a".repeat(16);
const RUN_B = "b".repeat(16);

function findBrowser() {
  if (process.env.TRACEFLEET_CHROME) return process.env.TRACEFLEET_CHROME;
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    for (const name of BROWSERS) {
      try {
        accessSync(join(dir, name), constants.X_OK);
        return join(dir, name);
      } catch {
        continue;
      }
    }
  }
  return null;
}

const browser = findBrowser();

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function until(read, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (last) return last;
    await delay(50);
  }
  throw new Error(`timed out waiting for ${label} (last ${JSON.stringify(last)})`);
}

function startPageServer() {
  const clients = new Set();
  const state = { moduleDelayMs: 0, posts: 0 };
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(livePage);
      return;
    }
    if (req.method === "GET" && req.url === "/accessibility.mjs") {
      await delay(state.moduleDelayMs);
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      res.end(accessibilityModule);
      return;
    }
    if (req.method === "GET" && req.url === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write(": open\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (req.method === "POST" && req.url === "/runs") {
      state.posts += 1;
      req.resume();
      res.writeHead(409, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "a run is already in progress" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        state,
        clients,
        push(message) {
          for (const client of clients) client.write(`data: ${JSON.stringify(message)}\n\n`);
        },
        close() {
          for (const client of clients) client.destroy();
          server.closeAllConnections();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}

function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

async function launchBrowser(profile) {
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--window-size=1200,900",
    "about:blank",
  ];
  if (process.env.CI) args.unshift("--no-sandbox");
  const child = spawn(browser, args, { stdio: "ignore", detached: true });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const killOnExit = () => signalGroup(child.pid, "SIGKILL");
  const killOnSignal = (signal) => {
    killOnExit();
    process.kill(process.pid, signal);
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  process.once("exit", killOnExit);
  for (const signal of signals) process.once(signal, killOnSignal);
  async function stop() {
    signalGroup(child.pid, "SIGTERM");
    await Promise.race([exited, delay(5000)]);
    signalGroup(child.pid, "SIGKILL");
    await exited;
    process.off("exit", killOnExit);
    for (const signal of signals) process.off(signal, killOnSignal);
  }
  try {
    return await connect(profile, stop);
  } catch (error) {
    await stop();
    throw error;
  }
}

async function connect(profile, stop) {
  const portFile = join(profile, "DevToolsActivePort");
  const port = await until(() => {
    try {
      return Number(readFileSync(portFile, "utf8").split("\n")[0]) || null;
    } catch {
      return null;
    }
  }, "DevToolsActivePort");
  const target = await until(async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
    return list.find((entry) => entry.type === "page");
  }, "a page target");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const waiters = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    for (const waiter of waiters.splice(0)) {
      if (waiter.method === message.method) waiter.resolve(message.params);
      else waiters.push(waiter);
    }
  });
  function send(method, params = {}) {
    nextId += 1;
    socket.send(JSON.stringify({ id: nextId, method, params }));
    return new Promise((resolve, reject) => pending.set(nextId, { resolve, reject }));
  }
  function once(method) {
    return new Promise((resolve) => waiters.push({ method, resolve }));
  }
  await send("Page.enable");
  await send("Runtime.enable");
  return {
    send,
    once,
    async close() {
      socket.close();
      await stop();
    },
  };
}

function pageTools(cdp) {
  async function evaluate(expression) {
    const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || expression);
    return result.result.value;
  }
  async function call(fn, ...args) {
    const { result: page } = await cdp.send("Runtime.evaluate", { expression: "document" });
    const result = await cdp.send("Runtime.callFunctionOn", {
      objectId: page.objectId,
      functionDeclaration: fn.toString(),
      arguments: args.map((value) => ({ value })),
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || fn.toString());
    return result.result.value;
  }
  async function key(name) {
    const codes = { Enter: 13, Escape: 27, Tab: 9 };
    const base = { key: name, code: name, windowsVirtualKeyCode: codes[name] };
    await cdp.send("Input.dispatchKeyEvent", { type: name === "Enter" ? "keyDown" : "rawKeyDown", ...base, ...(name === "Enter" ? { text: "\r" } : {}) });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }
  async function click(selector) {
    const box = await call((target) => {
      const rect = document.querySelector(target).getBoundingClientRect();
      return { x: rect.left + 5, y: rect.top + rect.height / 2 };
    }, selector);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    }
  }
  async function load(url) {
    const loaded = cdp.once("Page.loadEventFired");
    await cdp.send("Page.navigate", { url });
    await loaded;
  }
  return { evaluate, call, key, click, load };
}

function hexToRgb(hex) {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${red}, ${green}, ${blue})`;
}

function span(spanId, name, status, extra = {}) {
  return { spanId, name, status, parentSpanId: null, parentName: null, durationMs: 5, attributes: {}, ...extra };
}

test("the live page renders accessible cues and settings in a real browser", { skip: browser ? false : "no Chrome or Chromium on PATH", timeout: 60000 }, async (t) => {
  const profile = mkdtempSync(join(tmpdir(), "tracefleet-chrome-"));
  let server;
  let cdp;
  try {
    server = await startPageServer();
    cdp = await launchBrowser(profile);
    const { evaluate, call, key, click, load } = pageTools(cdp);
    const text = (selector) => call((target) => document.querySelector(target).textContent.replace(/\s+/g, " ").trim(), selector);
    const runButton = (runId) => `#runs button[data-run-id="${runId}"]`;
    const viewport = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await load(server.url);
    await until(() => server.clients.size === 1, "the event stream");
    server.push({ type: "hello", backend: "fixture", grokOnPath: false });

    await t.test("empty states show the idle cue", async () => {
      await until(() => evaluate(`document.documentElement.dataset.theme === "dark"`), "the dark theme");
      assert.equal(await text("#runs"), "○ Idle No traces yet");
      assert.equal(await text("#tree"), "○ Idle Select a trace to see its spans");
      assert.equal(await evaluate(`document.querySelector("#runs .badge span").getAttribute("aria-hidden")`), "true");
    });

    await t.test("a selected trace with no resident spans shows the idle cue", async () => {
      server.push({
        type: "snapshot",
        runs: [
          {
            runId: RUN_A, traceId: "1".repeat(32), status: "done", backend: "fixture", prompt: "first", output: "",
            spans: [
              span("s1", "root", "ok"),
              span("s2", "chat", "error", { statusMessage: "boom" }),
              span("s3", "tool", "running"),
              span("s4", "odd", "unset"),
            ],
          },
          { runId: RUN_B, traceId: "2".repeat(32), status: "cancelled", backend: "fixture", prompt: "second", output: "", spans: [] },
        ],
      });
      await until(() => evaluate(`document.querySelectorAll("#runs button").length === 2`), "two trace buttons");
      assert.equal(await text(runButton(RUN_A)), "11111111 ✓ OK fixture");
      assert.equal(await text(runButton(RUN_B)), "22222222 ⊘ Cancelled fixture");
      assert.equal(await text("#tree"), "○ Idle No spans in memory for this trace yet");
    });

    await t.test("span status cells pair glyphs with labels and keyboard focus survives re-render", async () => {
      await call((target) => document.querySelector(target).focus(), runButton(RUN_A));
      await key("Enter");
      await until(() => evaluate(`document.querySelectorAll("#tree td.status").length === 4`), "four span rows");
      const cells = await evaluate(`[...document.querySelectorAll("#tree td.status")].map((cell) => cell.textContent.trim())`);
      assert.deepEqual(cells, ["✓ OK", "✕ Error boom", "▲ Running", "○ Idle"]);
      assert.equal(await evaluate(`document.activeElement.dataset.runId`), RUN_A);
      server.push({ type: "span", runId: RUN_A, span: span("s5", "late", "ok") });
      await until(() => evaluate(`document.querySelectorAll("#tree td.status").length === 5`), "the new span");
      assert.equal(await evaluate(`document.activeElement.dataset.runId`), RUN_A);
    });

    await t.test("restoring trace focus does not scroll the page", async () => {
      await viewport(1200, 320);
      await call((target) => document.querySelector(target).focus(), runButton(RUN_A));
      const scrolled = await evaluate(`(() => { window.scrollTo(0, document.documentElement.scrollHeight); return window.scrollY; })()`);
      assert.ok(scrolled > 0, "the page did not scroll");
      server.push({ type: "span", runId: RUN_A, span: span("s6", "later", "ok") });
      await until(() => evaluate(`document.querySelectorAll("#tree td.status").length === 6`), "the later span");
      assert.equal(await evaluate(`window.scrollY`), scrolled);
      assert.equal(await evaluate(`document.activeElement.dataset.runId`), RUN_A);
      await evaluate(`window.scrollTo(0, 0)`);
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    });

    await t.test("notices, flags, and form errors pair a glyph with a label", async () => {
      server.push({ type: "bounds", runId: RUN_A, boundaryMs: 0, spilled: 3 });
      await until(() => evaluate(`document.querySelector("#bounds").textContent.includes("spilled")`), "the bounds notice");
      assert.equal(await text("#bounds"), "◷ Memory window boundary 1970-01-01T00:00:00.000Z. 3 spans spilled.");
      server.push({
        type: "degradation",
        items: [
          { runId: RUN_A, provider: "xai", kind: "timeout", classification: "provider", reason: "chat timed out twice" },
          { runId: RUN_A, provider: "xai", kind: "tool", classification: "local", reason: "one tool failed" },
        ],
      });
      await until(() => evaluate(`document.querySelectorAll("#degrade .flag").length === 2`), "two flags");
      assert.equal(await text("#degrade .flag.provider"), "⚠ Provider degradation chat timed out twice");
      assert.equal(await text("#degrade .flag.local"), "◆ Likely local bug one tool failed");
      await evaluate(`(() => { const form = document.querySelector("#form"); form.requestSubmit(); form.requestSubmit(); })()`);
      await until(() => server.state.posts === 2, "two submissions");
      await until(() => evaluate(`document.querySelector("#form-error").textContent.length > 0`), "the form error");
      await delay(300);
      assert.equal(await evaluate(`document.querySelectorAll("#form-error .badge").length`), 1);
      assert.equal(await text("#form-error"), "✕ Error a run is already in progress");
    });

    await t.test("the panel opens from the keyboard and closes on Escape, focus loss, and outside clicks", async () => {
      const open = () => evaluate(`!document.querySelector("#a11y-panel").hidden && document.querySelector("#a11y-toggle").getAttribute("aria-expanded") === "true"`);
      const closed = () => evaluate(`document.querySelector("#a11y-panel").hidden && document.querySelector("#a11y-toggle").getAttribute("aria-expanded") === "false"`);
      assert.equal(await closed(), true);
      await evaluate(`document.querySelector("#a11y-toggle").focus()`);
      await key("Enter");
      await until(open, "the open panel");
      await evaluate(`document.activeElement.blur()`);
      await key("Escape");
      await until(closed, "Escape to close the panel");
      assert.equal(await evaluate(`document.activeElement.id`), "a11y-toggle");
      await key("Enter");
      await until(open, "the reopened panel");
      await key("Tab");
      assert.equal(await evaluate(`document.activeElement.id`), "a11y-theme");
      await evaluate(`document.querySelector("#prompt-input").focus()`);
      await until(closed, "focus leaving the panel to close it");
      assert.equal(await evaluate(`document.activeElement.id`), "prompt-input");
      await click("#a11y-toggle");
      await until(open, "a click to open the panel");
      await click("#note");
      await until(closed, "an outside click to close the panel");
      await viewport(420, 900);
      const formTop = () => evaluate(`document.querySelector("#form").getBoundingClientRect().top`);
      const before = await formTop();
      await click("#a11y-toggle");
      await until(open, "the panel on a narrow screen");
      assert.equal(await formTop(), before, "opening the panel moved the page");
      await click("#note");
      await until(closed, "an outside click on a narrow screen");
      assert.equal(await formTop(), before, "closing the panel moved the page");
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    });

    await t.test("settings persist, apply before first paint, and reset", async () => {
      await evaluate(`(() => { const select = document.querySelector("#a11y-theme"); select.value = "light"; select.dispatchEvent(new Event("change")); })()`);
      const stored = () => call((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
      const saved = await stored();
      assert.equal(saved.theme, "light");
      assert.equal(await evaluate(`getComputedStyle(document.body).backgroundColor`), hexToRgb(PALETTES.light.default.bg));
      server.state.moduleDelayMs = 400;
      await load(server.url);
      server.state.moduleDelayMs = 0;
      assert.equal(await evaluate(`document.documentElement.dataset.theme`), "light");
      assert.equal(await evaluate(`document.querySelector("#a11y-theme").value`), "light");
      const timing = await until(() => evaluate(`(() => {
        const paint = performance.getEntriesByName("first-contentful-paint")[0];
        const module = performance.getEntriesByType("resource").find((entry) => entry.name.endsWith("/accessibility.mjs"));
        return paint && module ? { paint: paint.startTime, module: module.responseEnd } : null;
      })()`), "paint timing");
      assert.ok(timing.module >= 350, `module arrived at ${timing.module}ms, so the delay did not apply`);
      assert.ok(timing.paint >= timing.module, `first paint at ${timing.paint}ms came before the settings module at ${timing.module}ms`);
      await evaluate(`document.querySelector("#a11y-toggle").click()`);
      await evaluate(`document.querySelector("#a11y-reset").click()`);
      assert.equal((await stored()).theme, "dark");
      assert.equal(await evaluate(`getComputedStyle(document.body).backgroundColor`), hexToRgb(PALETTES.dark.default.bg));
    });
  } finally {
    await cdp?.close();
    await server?.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
