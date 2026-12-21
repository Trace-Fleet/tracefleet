import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const mjs = fileURLToPath(new URL("./xdg-open.mjs", import.meta.url));
const shim = fileURLToPath(new URL("./xdg-open", import.meta.url));
const handoff = fileURLToPath(new URL("../../HANDOFF.md", import.meta.url));
const unitPath = fileURLToPath(new URL("../systemd/noodle-tracefleet.service", import.meta.url));
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function policySection(text) {
  const lines = text.split("\n");
  const start = lines.indexOf("## Browser policy for noodle");
  assert.notEqual(start, -1);
  let end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  if (end < 0) end = lines.length;
  return lines.slice(start, end).join("\n").replace(/\n+$/, "");
}

function sendText(socket, text) {
  const payload = Buffer.from(text);
  const header = payload.length < 126
    ? Buffer.from([0x81, payload.length])
    : Buffer.concat([
      Buffer.from([0x81, 126, (payload.length >> 8) & 0xff, payload.length & 0xff]),
    ]);
  socket.write(Buffer.concat([header, payload]));
}

function attachFrames(socket, onText) {
  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;
      let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
      }
      buf = buf.subarray(offset + maskLen + len);
      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        const pong = Buffer.concat([Buffer.from([0x8a, payload.length]), payload]);
        socket.write(pong);
        continue;
      }
      if (opcode === 0x1) onText(payload.toString());
    }
  });
}

function startCdp({ listDelayMs = 0, blankNew = false, badList = "", wsOrigin = "" } = {}) {
  const tabs = [];
  const events = [];
  const sockets = new Set();
  let seq = 0;
  let port = 0;
  const server = createServer((req, res) => {
    const raw = req.url || "/";
    const split = raw.indexOf("?");
    const path = split === -1 ? raw : raw.slice(0, split);
    let query = split === -1 ? "" : raw.slice(split + 1);
    try {
      query = decodeURIComponent(query);
    } catch {
    }
    const json = (body) => {
      const text = JSON.stringify(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(text);
    };
    if (req.method === "GET" && path === "/json/version") {
      json({ webSocketDebuggerUrl: `${wsOrigin || `ws://127.0.0.1:${port}`}/devtools/browser` });
      return;
    }
    if (req.method === "GET" && path === "/json/list" && badList) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(badList);
      return;
    }
    if (req.method === "GET" && path === "/json/list") {
      const snapshot = tabs.map((tab) => ({ ...tab }));
      const reply = () => json(snapshot);
      if (listDelayMs) setTimeout(reply, listDelayMs);
      else reply();
      return;
    }
    if (req.method === "PUT" && path === "/json/new") {
      const id = `t${seq += 1}`;
      const tab = {
        id,
        type: "page",
        url: blankNew ? "about:blank" : query,
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${id}`,
      };
      tabs.push(tab);
      events.push({ op: "new", url: query });
      json(tab);
      return;
    }
    const activate = path.match(/^\/json\/activate\/(.+)$/);
    if (req.method === "GET" && activate) {
      events.push({ op: "activate", id: decodeURIComponent(activate[1]) });
      res.end("Target activated");
      return;
    }
    const close = path.match(/^\/json\/close\/(.+)$/);
    if (req.method === "GET" && close) {
      const id = decodeURIComponent(close[1]);
      const index = tabs.findIndex((tab) => tab.id === id);
      if (index >= 0) tabs.splice(index, 1);
      events.push({ op: "close", id });
      res.end("Target closed");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (req, socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const key = req.headers["sec-websocket-key"];
    const accept = createHash("sha1").update(key + GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n"
      + "Upgrade: websocket\r\n"
      + "Connection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n`
      + "\r\n",
    );
    attachFrames(socket, (text) => {
      const msg = JSON.parse(text);
      const page = (req.url || "").match(/^\/devtools\/page\/(.+)$/);
      if (msg.method === "Page.navigate" && page) {
        const tab = tabs.find((item) => item.id === page[1]);
        if (tab) tab.url = msg.params.url;
        events.push({ op: "navigate", id: page[1], url: msg.params.url });
        sendText(socket, JSON.stringify({ id: msg.id, result: { frameId: "main" } }));
        return;
      }
      if (msg.method === "Browser.close") {
        events.push({ op: "Browser.close" });
        tabs.splice(0, tabs.length);
        sendText(socket, JSON.stringify({ id: msg.id, result: {} }));
        socket.end();
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve({
        tabs,
        events,
        url: `http://127.0.0.1:${port}`,
        close: () => {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
    server.on("error", reject);
  });
}

function runtime() {
  return mkdtempSync(join(tmpdir(), "xdg-open-"));
}

function childEnv(dir, extra = {}) {
  const env = {
    ...process.env,
    XDG_RUNTIME_DIR: dir,
    TRACEFLEET_BROWSER_PROFILE: join(dir, "profile"),
    ...extra,
  };
  if (!Object.hasOwn(extra, "TRACEFLEET_CDP_URL")) delete env.TRACEFLEET_CDP_URL;
  return env;
}

function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mjs, ...args], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ status: code, stdout, stderr }));
  });
}

test("one tab per origin, then close the browser with the last tab", async () => {
  const cdp = await startCdp();
  const dir = runtime();
  const marker = join(dir, "tracefleet-browser");
  mkdirSync(marker);
  writeFileSync(join(marker, "old"), "marker");
  const env = childEnv(dir, { TRACEFLEET_CDP_URL: cdp.url });
  try {
    const first = await run(["http://localhost:3000"], env);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(cdp.events.map((event) => event.op), ["new"]);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.tabs[0].url, "http://localhost:3000");
    assert.equal(cdp.events[0].url, "http://localhost:3000");

    const second = await run(["http://localhost:3000/other"], env);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.tabs[0].url, "http://localhost:3000/other");
    assert.deepEqual(
      cdp.events.filter((event) => event.op === "new").map((event) => event.url),
      ["http://localhost:3000"],
    );
    assert.deepEqual(
      cdp.events.filter((event) => event.op === "navigate").map((event) => event.url),
      ["http://localhost:3000/other"],
    );
    assert.equal(cdp.events.some((event) => event.op === "activate"), true);

    const third = await run(["https://github.com/x"], env);
    assert.equal(third.status, 0, third.stderr);
    assert.equal(cdp.tabs.length, 2);
    assert.deepEqual(cdp.tabs.map((tab) => tab.url), [
      "http://localhost:3000/other",
      "https://github.com/x",
    ]);

    const status = await run(["--status"], env);
    assert.equal(status.status, 0, status.stderr);
    assert.equal(status.stdout, "http://localhost:3000\nhttps://github.com:443\n");

    const closeDash = await run(["--close", "http://localhost:3000"], env);
    assert.equal(closeDash.status, 0, closeDash.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.tabs[0].url, "https://github.com/x");
    assert.equal(cdp.events.some((event) => event.op === "Browser.close"), false);

    const closeHub = await run(["--close", "https://github.com"], env);
    assert.equal(closeHub.status, 0, closeHub.stderr);
    assert.equal(cdp.tabs.length, 0);
    assert.equal(cdp.events.filter((event) => event.op === "Browser.close").length, 1);
    assert.equal(cdp.events.some((event) => event.op === "new" && event.url === "https://github.com/x"), true);
    assert.equal(existsSync(marker), false);
  } finally {
    await cdp.close();
  }
});

test("mailto passes through every time", () => {
  const dir = runtime();
  const bin = join(dir, "bin");
  const log = join(dir, "log");
  mkdirSync(bin);
  writeFileSync(join(bin, "xdg-open"), "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$TRACEFLEET_BROWSER_LOG\"\n");
  spawnSync("chmod", ["+x", join(bin, "xdg-open")]);
  const env = childEnv(dir, {
    PATH: `${bin}:${process.env.PATH}`,
    TRACEFLEET_BROWSER_LOG: log,
  });
  const once = spawnSync(shim, ["mailto:a@b.c"], { env, encoding: "utf8" });
  const twice = spawnSync(shim, ["mailto:a@b.c"], { env, encoding: "utf8" });
  assert.equal(once.status, 0, once.stderr);
  assert.equal(twice.status, 0, twice.stderr);
  assert.equal(readFileSync(log, "utf8"), "mailto:a@b.c\nmailto:a@b.c\n");
});

test("a debugging endpoint off loopback is refused before any request", async () => {
  let hits = 0;
  const server = createServer((req, res) => {
    hits += 1;
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.2", resolve));
  const target = `127.0.0.2:${server.address().port}`;
  const dir = runtime();
  try {
    for (const [extra, message] of [
      [{ TRACEFLEET_CDP_URL: `http://${target}` }, /^xdg-open: endpoint must be loopback/],
      [{ TRACEFLEET_CDP_PORT: `9322@${target}` }, /^xdg-open: endpoint must not contain credentials/],
    ]) {
      const result = await run(["--status"], childEnv(dir, extra));
      assert.equal(hits, 0);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, message);
    }
  } finally {
    server.close();
  }
});

test("a debugging socket off loopback is refused before it connects", async () => {
  let hits = 0;
  const rogue = createServer();
  rogue.on("connection", (socket) => {
    hits += 1;
    socket.destroy();
  });
  await new Promise((resolve) => rogue.listen(0, "127.0.0.2", resolve));
  const wsOrigin = `http://127.0.0.2:${rogue.address().port}`.replace("http", "ws");
  const cdp = await startCdp({ wsOrigin });
  const env = childEnv(runtime(), { TRACEFLEET_CDP_URL: cdp.url });
  try {
    const closed = await run(["--close-all"], env);
    assert.equal(hits, 0);
    assert.equal(closed.status, 1, closed.stderr);
    assert.match(closed.stderr, /^xdg-open: endpoint must be loopback: ws:/);

    cdp.tabs.push({
      id: "t0",
      type: "page",
      url: "http://localhost:3000/",
      webSocketDebuggerUrl: `${wsOrigin}/devtools/page/t0`,
    });
    const opened = await run(["http://localhost:3000/private"], env);
    assert.equal(hits, 0);
    assert.equal(opened.status, 1, opened.stderr);
    assert.match(opened.stderr, /^xdg-open: endpoint must be loopback: ws:/);
  } finally {
    await cdp.close();
    rogue.close();
  }
});

test("a missing Chrome fails before launch", async () => {
  const dir = runtime();
  const empty = join(dir, "empty");
  mkdirSync(empty);
  const result = await run(["http://localhost:3000"], childEnv(dir, {
    PATH: empty,
    TRACEFLEET_CDP_PORT: "1",
  }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /xdg-open: google-chrome-stable or google-chrome not found on PATH/);
});

test("close leaves Chrome alone when the port is down", async () => {
  const dir = runtime();
  const result = await run(["--close", "http://localhost:3000"], childEnv(dir, {
    TRACEFLEET_CDP_PORT: "1",
    PATH: dir,
  }));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
});

test("a launch is one window in the dedicated profile", async () => {
  const dir = runtime();
  const bin = join(dir, "bin");
  const argsFile = join(dir, "chrome-args");
  const profile = join(dir, "profile");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "google-chrome-stable"),
    "#!/bin/sh\nprintf '%s\\n' \"$@\" >> \"$TRACEFLEET_CHROME_ARGS\"\n",
  );
  spawnSync("chmod", ["+x", join(bin, "google-chrome-stable")]);
  const result = await run(["http://localhost:3000"], childEnv(dir, {
    PATH: bin,
    TRACEFLEET_CDP_PORT: "1",
    TRACEFLEET_CDP_TIMEOUT_MS: "350",
    TRACEFLEET_BROWSER_PROFILE: profile,
    TRACEFLEET_CHROME_ARGS: argsFile,
  }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Chrome did not open http:\/\/127.0.0.1:1/);
  assert.deepEqual(readFileSync(argsFile, "utf8").trim().split("\n"), [
    `--user-data-dir=${profile}`,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=1",
    "--no-first-run",
    "--no-default-browser-check",
    "http://localhost:3000",
  ]);
});

test("startup cleanup does not close the tab just created", async () => {
  const cdp = await startCdp({ blankNew: true });
  cdp.tabs.push({
    id: "startup",
    type: "page",
    url: "about:blank",
    webSocketDebuggerUrl: `${cdp.url.replace("http", "ws")}/devtools/page/startup`,
  });
  const dir = runtime();
  const env = childEnv(dir, { TRACEFLEET_CDP_URL: cdp.url });
  try {
    const opened = await run(["http://localhost:4000/dash"], env);
    assert.equal(opened.status, 0, opened.stderr);
    assert.deepEqual(cdp.tabs.map((tab) => tab.id), ["t1"]);
    assert.equal(cdp.events.some((event) => event.op === "close" && event.id === "t1"), false);
    assert.equal(cdp.events.some((event) => event.op === "close" && event.id === "startup"), true);
  } finally {
    await cdp.close();
  }
});

test("fragments survive a new tab and a later navigation", async () => {
  const cdp = await startCdp();
  const dir = runtime();
  const env = childEnv(dir, { TRACEFLEET_CDP_URL: cdp.url });
  try {
    const first = await run(["http://localhost:3000/path#one"], env);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.tabs[0].url, "http://localhost:3000/path#one");
    const second = await run(["http://localhost:3000/other#two"], env);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.tabs[0].url, "http://localhost:3000/other#two");
    assert.equal(
      cdp.events.find((event) => event.op === "navigate").url,
      "http://localhost:3000/other#two",
    );
  } finally {
    await cdp.close();
  }
});

test("ipv6 origins are bracketed once", async () => {
  const cdp = await startCdp();
  const dir = runtime();
  const env = childEnv(dir, { TRACEFLEET_CDP_URL: cdp.url });
  try {
    const opened = await run(["http://[::1]:3000/path"], env);
    assert.equal(opened.status, 0, opened.stderr);
    const status = await run(["--status"], env);
    assert.equal(status.status, 0, status.stderr);
    assert.equal(status.stdout, "http://[::1]:3000\n");
    const again = await run(["http://[::1]:3000/other"], env);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(cdp.tabs.length, 1);
  } finally {
    await cdp.close();
  }
});

test("a delayed reclaim cannot steal a live lock", async () => {
  const cdp = await startCdp({ listDelayMs: 900 });
  const dir = runtime();
  writeFileSync(join(dir, "tracefleet-xdg-open.lock"), "999999\n");
  const fast = childEnv(dir, {
    TRACEFLEET_CDP_URL: cdp.url,
    TRACEFLEET_LOCK_RECLAIM_DELAY_MS: "0",
  });
  const slow = childEnv(dir, {
    TRACEFLEET_CDP_URL: cdp.url,
    TRACEFLEET_LOCK_RECLAIM_DELAY_MS: "700",
  });
  try {
    const right = run(["http://localhost:9/b"], slow);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const left = await run(["http://localhost:9/a"], fast);
    const finished = await right;
    assert.equal(left.status, 0, left.stderr);
    assert.equal(finished.status, 0, finished.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.events.filter((event) => event.op === "new").length, 1);
  } finally {
    await cdp.close();
  }
});

test("two processes cannot both reclaim a dead lock", async () => {
  const cdp = await startCdp({ listDelayMs: 300 });
  const dir = runtime();
  writeFileSync(join(dir, "tracefleet-xdg-open.lock"), "999999\n");
  const env = childEnv(dir, {
    TRACEFLEET_CDP_URL: cdp.url,
    TRACEFLEET_LOCK_RECLAIM_DELAY_MS: "200",
  });
  try {
    const [left, right] = await Promise.all([
      run(["http://localhost:9/a"], env),
      run(["http://localhost:9/b"], env),
    ]);
    assert.equal(left.status, 0, left.stderr);
    assert.equal(right.status, 0, right.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.events.filter((event) => event.op === "new").length, 1);
  } finally {
    await cdp.close();
  }
});

test("a newline in an error cannot forge a log line", async () => {
  const cdp = await startCdp({ badList: "xx\nFORGED" });
  const dir = runtime();
  const env = childEnv(dir, { TRACEFLEET_CDP_URL: cdp.url });
  try {
    const result = await run(["http://localhost:3000/"], env);
    assert.notEqual(result.status, 0);
    const lines = result.stderr.split(/\r?\n/).filter((line) => line.length > 0);
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines[0], /^FORGED/);
    assert.match(lines[0], /not valid JSON/);
  } finally {
    await cdp.close();
  }
});

test("concurrent opens of one origin share a tab", async () => {
  const cdp = await startCdp({ listDelayMs: 200 });
  const dir = runtime();
  const env = childEnv(dir, { TRACEFLEET_CDP_URL: cdp.url });
  const runAsync = (url) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mjs, url], { env });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, stderr }));
  });
  try {
    const [left, right] = await Promise.all([
      runAsync("http://localhost:9/a"),
      runAsync("http://localhost:9/b"),
    ]);
    assert.equal(left.code, 0, left.stderr);
    assert.equal(right.code, 0, right.stderr);
    assert.equal(cdp.tabs.length, 1);
    assert.equal(cdp.events.filter((event) => event.op === "new").length, 1);
    assert.equal(cdp.events.filter((event) => event.op === "navigate").length, 1);
  } finally {
    await cdp.close();
  }
});

test("help prints the policy section", async () => {
  const dir = runtime();
  const result = await run(["--help"], childEnv(dir));
  assert.equal(result.status, 0, result.stderr);
  const help = result.stdout.replace(/\n+$/, "");
  const section = policySection(readFileSync(handoff, "utf8"));
  assert.equal(help, section);
  assert.match(help, /\$HOME\/\.local\/state\/tracefleet\/chrome-profile/);
  assert.match(help, /127\.0\.0\.1/);
  assert.match(help, /9322/);
  assert.match(help, /Page\.navigate/);
  assert.match(help, /No new-window flag is added/);
  assert.match(help, /signed out of everything/);
  assert.match(help, /ExecStopPost/);
  assert.match(help, /SERVICE_RESULT/);
  assert.match(help, /crash-restart closes the tab/);
  assert.match(help, /google-chrome-stable or google-chrome not found on PATH/);
  assert.match(help, /ops\/bin` first/);
  assert.doesNotMatch(help, /not opening another/);
});

test("the unit closes the dashboard after a stop", () => {
  const text = readFileSync(unitPath, "utf8");
  assert.match(text, /^Environment=PATH=%h\/code\/tracefleet\/ops\/bin:%h\/\.local\/bin:\/usr\/local\/bin:\/usr\/bin$/m);
  assert.match(text, /^ExecStart=%h\/code\/tracefleet\/ops\/bin\/noodle-tracefleet$/m);
  assert.match(text, /^KillMode=mixed$/m);
  assert.match(text, /^KillSignal=SIGTERM$/m);
  assert.match(text, /^TimeoutStopSec=90$/m);
  assert.match(text, /^Environment=NOODLE_NO_BROWSER=1$/m);
  assert.match(text, /ExecStopPost=\/bin\/sh -c 'exec %h\/code\/tracefleet\/ops\/bin\/xdg-open --close http:\/\/localhost:3000'/);
  assert.doesNotMatch(text, /^(Environment=)?(DISPLAY|WAYLAND_DISPLAY)=/m);
});
