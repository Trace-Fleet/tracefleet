import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { startLive } from "../demo/live-server.mjs";
import {
  chooseDelegation,
  liveBackendForChoice,
  preferredProviderPath,
  preferredSpanAttributes,
  readPreferredProvider,
} from "../src/preferred-provider.js";
import { defaultFixtureDir, loadFixture, replayRecords } from "../src/replay.js";

const NOW = Date.parse("2026-12-17T20:10:00.000Z");
const HOUR = 60 * 60 * 1000;

function workspace() {
  return mkdtempSync(join(tmpdir(), "tracefleet-pref-"));
}

function isolatedEnv(root, extra = {}) {
  return {
    HOME: root,
    XDG_STATE_HOME: join(root, "xdg-state"),
    ...extra,
  };
}

function preference(overrides = {}) {
  return {
    version: 1,
    provider: "xai",
    from: "openai",
    setAt: "2026-12-17T20:10:00.000Z",
    source: "health-panel",
    reason: "Codex is failing; Grok is working normally.",
    ...overrides,
  };
}

function writePreference(path, value) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
}

test("path uses TRACEFLEET_PREFERRED_PROVIDER_FILE, then XDG_STATE_HOME, then HOME", () => {
  const root = workspace();
  try {
    const override = join(root, "custom.json");
    assert.equal(
      preferredProviderPath(isolatedEnv(root, { TRACEFLEET_PREFERRED_PROVIDER_FILE: override })),
      override,
    );
    assert.equal(
      preferredProviderPath(isolatedEnv(root)),
      join(root, "xdg-state", "tracefleet", "preferred-provider.json"),
    );
    assert.equal(
      preferredProviderPath({ HOME: root }),
      join(root, ".local", "state", "tracefleet", "preferred-provider.json"),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a missing preferred-provider file is none", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    const read = readPreferredProvider(env, { now: NOW });
    assert.equal(read.status, "none");
    assert.equal(read.reason, "missing");
    assert.equal(read.path, preferredProviderPath(env));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a valid fresh preferred-provider file is honored", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    const path = preferredProviderPath(env);
    writePreference(path, preference());
    const read = readPreferredProvider(env, { now: NOW });
    assert.equal(read.status, "honored");
    assert.equal(read.provider, "xai");
    assert.equal(read.from, "openai");
    assert.equal(read.source, "health-panel");
    assert.equal(read.setAt, "2026-12-17T20:10:00.000Z");
    assert.equal(read.path, path);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a preferred-provider file older than 24 hours is stale", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    writePreference(preferredProviderPath(env), preference({
      setAt: new Date(NOW - (24 * HOUR) - 1).toISOString(),
    }));
    const stale = readPreferredProvider(env, { now: NOW });
    assert.equal(stale.status, "none");
    assert.equal(stale.reason, "stale");
    writePreference(preferredProviderPath(env), preference({
      setAt: new Date(NOW - (24 * HOUR)).toISOString(),
    }));
    const edge = readPreferredProvider(env, { now: NOW });
    assert.equal(edge.status, "honored");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("invalid JSON, wrong version, and unknown provider are ignored", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    const path = preferredProviderPath(env);
    writePreference(path, "{");
    assert.equal(readPreferredProvider(env, { now: NOW }).reason, "invalid");
    writePreference(path, preference({ version: 2 }));
    assert.equal(readPreferredProvider(env, { now: NOW }).reason, "invalid");
    writePreference(path, preference({ provider: "grok" }));
    assert.equal(readPreferredProvider(env, { now: NOW }).reason, "invalid");
    writePreference(path, preference({ setAt: "yesterday" }));
    assert.equal(readPreferredProvider(env, { now: NOW }).reason, "invalid");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("TRACEFLEET_PREFERRED_PROVIDER_FILE overrides the XDG path", () => {
  const root = workspace();
  try {
    const override = join(root, "override.json");
    const env = isolatedEnv(root, { TRACEFLEET_PREFERRED_PROVIDER_FILE: override });
    writePreference(preferredProviderPath(isolatedEnv(root)), preference({ provider: "openai" }));
    writePreference(override, preference({ provider: "anthropic" }));
    const read = readPreferredProvider(env, { now: NOW });
    assert.equal(read.status, "honored");
    assert.equal(read.provider, "anthropic");
    assert.equal(read.path, override);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("caller choice wins, then a fresh file, then the default", () => {
  const honored = {
    status: "honored",
    provider: "openai",
    from: "xai",
    setAt: "2026-12-17T20:10:00.000Z",
    source: "health-panel",
    reason: "switch",
    path: "/tmp/preferred-provider.json",
  };
  const none = { status: "none", reason: "missing", path: "/tmp/preferred-provider.json" };
  assert.deepEqual(chooseDelegation({ explicit: "google", preference: honored, fallback: "xai" }), {
    provider: "google",
    choice: "caller",
    preference: honored,
  });
  assert.equal(chooseDelegation({ explicit: null, preference: honored, fallback: "xai" }).provider, "openai");
  assert.equal(chooseDelegation({ explicit: null, preference: honored, fallback: "xai" }).choice, "preferred");
  assert.equal(chooseDelegation({ explicit: null, preference: none, fallback: "xai" }).provider, "xai");
  assert.equal(chooseDelegation({ explicit: null, preference: none, fallback: "xai" }).choice, "default");
  assert.equal(liveBackendForChoice({ explicitBackend: "fixture", choice: { provider: "xai" }, grokAvailable: true }), "fixture");
  assert.equal(liveBackendForChoice({ explicitBackend: null, choice: { provider: "xai" }, grokAvailable: true }), "grok");
  assert.equal(liveBackendForChoice({ explicitBackend: null, choice: { provider: "openai" }, grokAvailable: true }), "fixture");
  assert.equal(liveBackendForChoice({ explicitBackend: null, choice: { provider: "xai", choice: "default" }, grokAvailable: true, fallbackBackend: "grok" }), "grok");
});

test("chief-of-staff span attributes record the preference or why it was ignored", () => {
  const honored = preferredSpanAttributes({
    status: "honored",
    provider: "xai",
    source: "health-panel",
    path: "/tmp/preferred-provider.json",
  });
  assert.equal(honored["tracefleet.preferred_provider"], "xai");
  assert.equal(honored["tracefleet.preferred_provider.source"], "health-panel");
  assert.equal(Object.hasOwn(honored, "tracefleet.preferred_provider.ignored"), false);
  const ignored = preferredSpanAttributes({ status: "none", reason: "stale", path: "/tmp/preferred-provider.json" });
  assert.equal(ignored["tracefleet.preferred_provider.ignored"], "stale");
  assert.equal(Object.hasOwn(ignored, "tracefleet.preferred_provider"), false);
});

test("replay stamps the chief-of-staff span from the preferred-provider file", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    writePreference(preferredProviderPath(env), preference());
    const fixture = loadFixture(defaultFixtureDir());
    const honored = replayRecords(fixture, { env, now: NOW, cwd: root });
    assert.equal(honored.root.attributes["tracefleet.preferred_provider"], "xai");
    assert.equal(honored.root.attributes["tracefleet.preferred_provider.source"], "health-panel");
    writePreference(preferredProviderPath(env), "{");
    const invalid = replayRecords(fixture, { env, now: NOW, cwd: root });
    assert.equal(invalid.root.attributes["tracefleet.preferred_provider.ignored"], "invalid");
    const caller = replayRecords(fixture, { env, now: NOW, cwd: root, provider: "google" });
    assert.equal(caller.root.attributes["tracefleet.preferred_provider.ignored"], "invalid");
    writePreference(preferredProviderPath(env), preference({ provider: "openai" }));
    const winner = replayRecords(fixture, { env, now: NOW, cwd: root, provider: "google" });
    assert.equal(winner.root.attributes["tracefleet.preferred_provider"], "openai");
    assert.equal(winner.provider, "google");
    const chosen = replayRecords(fixture, { env, now: NOW, cwd: root });
    assert.equal(chosen.provider, "openai");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reading a preferred-provider directory does not throw", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    mkdirSync(preferredProviderPath(env), { recursive: true });
    const read = readPreferredProvider(env, { now: NOW });
    assert.equal(read.status, "none");
    assert.equal(read.reason, "invalid");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the reader does not write the preferred-provider file", () => {
  const root = workspace();
  try {
    const env = isolatedEnv(root);
    const path = preferredProviderPath(env);
    writePreference(path, preference());
    const before = readFileSync(path, "utf8");
    readPreferredProvider(env, { now: NOW });
    assert.equal(readFileSync(path, "utf8"), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function fakeGrokPath(root) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const grok = join(bin, "grok");
  writeFileSync(grok, "#!/bin/sh\nexit 0\n");
  chmodSync(grok, 0o755);
  return bin;
}

function jsonlRows(dir) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "spans.jsonl") found.push(full);
    }
  };
  walk(dir);
  if (found.length === 0) return [];
  return readFileSync(found[0], "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

async function waitForChief(stateDir) {
  for (let i = 0; i < 80; i += 1) {
    const rows = jsonlRows(stateDir);
    const chief = rows.find((row) => row.name === "invoke_agent chief-of-staff" && row.endTimeUnixNano);
    if (chief) return chief;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("chief-of-staff span did not finish");
}

test("live demo honors a fresh preferred-provider file unless the caller chose a backend", { timeout: 15000 }, async () => {
  const root = workspace();
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-pref-live-"));
  const bin = fakeGrokPath(root);
  const env = isolatedEnv(root, {
    PATH: bin,
    TRACEFLEET_STATE_DIR: stateDir,
  });
  writePreference(preferredProviderPath(env), preference({ provider: "openai", from: "xai" }));
  let live;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      fixtureGapMs: 0,
      otlpEndpoint: null,
      env,
      now: () => NOW,
    });
    assert.equal(live.backend, "fixture");
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "prefer openai" }),
    });
    assert.equal(posted.status, 202);
    const body = await posted.json();
    assert.equal(body.backend, "fixture");
    const chief = await waitForChief(stateDir);
    assert.equal(chief.attributes["tracefleet.preferred_provider"], "openai");
    assert.equal(chief.attributes["tracefleet.preferred_provider.source"], "health-panel");
    assert.equal(chief.attributes["tracefleet.provider"], "openai");
    await live.shutdown();
    live = await startLive({
      port: 0,
      stateDir: mkdtempSync(join(tmpdir(), "tracefleet-pref-live-caller-")),
      backend: "fixture",
      fixtureGapMs: 0,
      otlpEndpoint: null,
      env: { ...env, TRACEFLEET_STATE_DIR: undefined },
      now: () => NOW,
    });
    writePreference(preferredProviderPath(env), preference({ provider: "xai" }));
    assert.equal(live.backend, "fixture");
    await live.shutdown();
    live = await startLive({
      port: 0,
      stateDir: mkdtempSync(join(tmpdir(), "tracefleet-pref-live-xai-")),
      fixtureGapMs: 0,
      otlpEndpoint: null,
      env,
      now: () => NOW,
    });
    assert.equal(live.backend, "grok");
  } finally {
    if (live) await live.shutdown();
    rmSync(root, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("live demo records why a preferred-provider file was ignored", { timeout: 15000 }, async () => {
  const root = workspace();
  const stateDir = mkdtempSync(join(tmpdir(), "tracefleet-pref-live-missing-"));
  const env = isolatedEnv(root, {
    PATH: "",
    TRACEFLEET_STATE_DIR: stateDir,
    TRACEFLEET_PREFERRED_PROVIDER_FILE: join(root, "missing.json"),
  });
  let live;
  try {
    live = await startLive({
      port: 0,
      stateDir,
      fixtureGapMs: 0,
      otlpEndpoint: null,
      env,
      now: () => NOW,
    });
    const posted = await fetch(`${live.url}runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "missing preference", backend: "fixture" }),
    });
    assert.equal(posted.status, 202);
    const chief = await waitForChief(stateDir);
    assert.equal(chief.attributes["tracefleet.preferred_provider.ignored"], "missing");
  } finally {
    if (live) await live.shutdown();
    rmSync(root, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  }
});
