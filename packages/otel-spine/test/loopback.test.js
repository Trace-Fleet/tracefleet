import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { fetchLoopback } from "../demo/paths.mjs";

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
    for (const url of [`http://127.0.0.2:${port}/`, `http://127.0.0.1:1@127.0.0.2:${port}/`]) {
      await assert.rejects(fetchLoopback(url), /endpoint must be loopback/);
    }
    assert.equal(hits, 0);
  } finally {
    other.close();
  }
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
