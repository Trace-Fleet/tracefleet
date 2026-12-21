import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { assertLoopback, fetchLoopback } from "../demo/paths.mjs";

function listen(host, onRequest) {
  const server = createServer(onRequest);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve(server));
  });
}

test("fetchLoopback refuses other hosts before it connects", async () => {
  let hits = 0;
  const other = await listen("127.0.0.2", (req, res) => {
    hits += 1;
    res.end();
  });
  const port = other.address().port;
  try {
    await assert.rejects(fetchLoopback(`http://127.0.0.2:${port}/`), /endpoint must be loopback/);
    await assert.rejects(fetchLoopback(`http://127.0.0.1:1@127.0.0.2:${port}/`), /must not contain credentials/);
    assert.equal(hits, 0);
  } finally {
    other.close();
  }
});

test("assertLoopback rejects credentials without printing them", () => {
  for (const userinfo of ["name", ":hunter2", "name:hunter2"]) {
    assert.throws(() => assertLoopback(`http://${userinfo}@127.0.0.1:4319/`), (error) => {
      assert.match(error.message, /^endpoint must not contain credentials$/);
      return true;
    });
  }
});

test("assertLoopback does not print an endpoint that it cannot parse", () => {
  assert.throws(() => assertLoopback("http://name:hunter2@127.0.0.1:99999/"), (error) => {
    assert.match(error.message, /^bad endpoint/);
    assert.doesNotMatch(error.message, /hunter2/);
    return true;
  });
});

test("assertLoopback does not print an endpoint with the wrong scheme", () => {
  assert.throws(() => assertLoopback("name:hunter2@127.0.0.1:4319"), (error) => {
    assert.match(error.message, /^endpoint must be http\(s\)/);
    assert.doesNotMatch(error.message, /hunter2/);
    return true;
  });
});

test("assertLoopback keeps the http and ws schemes apart", () => {
  assert.equal(assertLoopback("ws://localhost:9322/x", "ws").hostname, "localhost");
  assert.equal(assertLoopback("wss://127.0.0.1:9322/x", "ws").protocol, "wss:");
  assert.throws(() => assertLoopback("http://127.0.0.1:9322/", "ws"), /must be ws\(s\)/);
  assert.throws(() => assertLoopback("ws://127.0.0.1:9322/"), /must be http\(s\)/);
});

test("fetchLoopback does not follow a redirect, even when the caller asks", async () => {
  let hits = 0;
  const target = await listen("127.0.0.1", (req, res) => {
    hits += 1;
    res.end();
  });
  const source = await listen("127.0.0.1", (req, res) => {
    res.writeHead(302, { location: `http://127.0.0.1:${target.address().port}/` });
    res.end();
  });
  try {
    await assert.rejects(fetchLoopback(`http://127.0.0.1:${source.address().port}/`, { redirect: "follow" }));
    assert.equal(hits, 0);
  } finally {
    source.close();
    target.close();
  }
});
