import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalProvider,
  createDegradeWatch,
  degradationLink,
  degradeConfig,
  knownProviderFromModel,
  providerOf,
  signalOf,
} from "../src/degrade.js";

const providers = [
  ["anthropic", "anthropic", "claude-3"],
  ["openai", "openai", "codex"],
  ["xai", "xai", "grok-4.7"],
  ["google", "google", "gemini-2"],
];

function chat(extra = {}) {
  return {
    kind: "llm",
    spanId: extra.spanId || "span",
    traceId: extra.traceId || "trace",
    status: extra.status || null,
    attributes: {
      "gen_ai.provider.name": extra.provider,
      "http.response.status_code": extra.http,
      "error.type": extra.errorType,
      ...(extra.attributes || {}),
    },
  };
}

test("known providers map from provider, system, and model names", () => {
  for (const [id, name, model] of providers) {
    assert.equal(canonicalProvider(name), id);
    assert.equal(canonicalProvider(model), id);
    assert.equal(knownProviderFromModel(model), id);
    assert.equal(providerOf({ "gen_ai.provider.name": name }), id);
    assert.equal(providerOf({ "gen_ai.system": model }), id);
    assert.equal(providerOf({ "gen_ai.request.model": model }), id);
  }
  assert.equal(providerOf({ "gen_ai.provider.name": "some-other" }), "some-other");
  assert.equal(knownProviderFromModel("unknown"), null);
  assert.equal(providerOf({}), "unknown");
});

test("thresholds come from named defaults and env overrides", () => {
  const defaults = degradeConfig({});
  assert.equal(defaults.windowMs, 60_000);
  assert.equal(defaults.errorBurst, 3);
  assert.equal(defaults.timeoutMin, 2);
  assert.equal(defaults.stallMs, 15_000);
  assert.equal(defaults.padMs, 5_000);
  const custom = degradeConfig({
    TRACEFLEET_DEGRADE_WINDOW_MS: "1000",
    TRACEFLEET_DEGRADE_ERROR_BURST: "4",
    TRACEFLEET_DEGRADE_TIMEOUT_MIN: "3",
    TRACEFLEET_DEGRADE_STALL_MS: "50",
    TRACEFLEET_DEGRADE_LINK_PAD_MS: "2000",
  });
  assert.deepEqual(custom, { windowMs: 1000, errorBurst: 4, timeoutMin: 3, stallMs: 50, padMs: 2000 });
  assert.equal(degradeConfig({ TRACEFLEET_DEGRADE_WINDOW_MS: "nope" }).windowMs, 60_000);
});

test("a single upstream failure is local and a burst or cross-run pattern is provider", () => {
  const watch = createDegradeWatch(degradeConfig({}));
  watch.finish(chat({ provider: "xai", http: 503, spanId: "a" }), "run-1", 1_000);
  let found = watch.findings(1_000);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "error_burst");
  assert.equal(found[0].classification, "local");
  watch.finish(chat({ provider: "xai", http: 503, spanId: "b" }), "run-1", 1_100);
  watch.finish(chat({ provider: "xai", http: 429, spanId: "c" }), "run-1", 1_200);
  found = watch.findings(1_200);
  const burst = found.find((item) => item.classification === "provider" && item.kind === "error_burst");
  assert.ok(burst);
  assert.equal(burst.count, 3);
  assert.equal(burst.provider, "xai");

  const across = createDegradeWatch(degradeConfig({}));
  across.finish(chat({ provider: "anthropic", errorType: "connection_reset", spanId: "d" }), "run-a", 2_000);
  across.finish(chat({ provider: "claude", status: { code: "error", message: "connection reset" }, spanId: "e" }), "run-b", 2_100);
  const pattern = across.findings(2_100).find((item) => item.classification === "provider");
  assert.equal(pattern.provider, "anthropic");
  assert.equal(pattern.kind, "error_burst");
});

test("timeouts, local http errors, and tool errors stay in their classes", () => {
  for (const [id] of providers) {
    const watch = createDegradeWatch(degradeConfig({}));
    watch.finish(chat({ provider: id, errorType: "timeout", spanId: "t1" }), "run", 5_000);
    const one = watch.findings(5_000)[0];
    assert.equal(one.kind, "timeout");
    assert.equal(one.classification, "local");
    assert.equal(one.provider, id);
    watch.finish(chat({ provider: id, status: { code: "error", message: "timeout" }, spanId: "t2" }), "run", 5_100);
    const two = watch.findings(5_100).find((item) => item.classification === "provider");
    assert.equal(two.kind, "timeout");
    assert.equal(two.count, 2);
  }
  const local = createDegradeWatch(degradeConfig({}));
  local.finish(chat({ provider: "openai", http: 400, spanId: "bad" }), "run", 6_000);
  local.finish({ kind: "tool", spanId: "tool", traceId: "trace", status: { code: "error" }, attributes: { "gen_ai.provider.name": "openai" } }, "run", 6_100);
  local.finish(chat({ provider: "openai", errorType: "internal", spanId: "own" }), "run", 6_200);
  const rows = local.findings(6_200);
  assert.equal(rows.every((item) => item.classification === "local"), true);
  assert.equal(rows.some((item) => item.kind === "timeout"), false);
  assert.equal(signalOf({ kind: "tool", status: { code: "error" }, attributes: {} }), "tool");
});

test("a stall is local for one open chat and provider when several chats stall", () => {
  const one = createDegradeWatch(degradeConfig({ TRACEFLEET_DEGRADE_STALL_MS: "1000" }));
  one.progress(chat({ provider: "google", spanId: "g1" }), "run", 10_000);
  assert.equal(one.findings(10_500).some((item) => item.kind === "stall"), false);
  const stalled = one.findings(11_000).filter((item) => item.kind === "stall");
  assert.equal(stalled.length, 1);
  assert.equal(stalled[0].classification, "local");
  assert.equal(stalled[0].provider, "google");

  const many = createDegradeWatch(degradeConfig({ TRACEFLEET_DEGRADE_STALL_MS: "1000" }));
  many.progress(chat({ provider: "gemini", spanId: "g1", traceId: "t1" }), "run-1", 10_000);
  many.progress(chat({ provider: "google", spanId: "g2", traceId: "t2" }), "run-2", 10_000);
  const both = many.findings(11_000).find((item) => item.kind === "stall");
  assert.equal(both.classification, "provider");
  assert.equal(both.count, 2);
});

test("samples leave the sliding window", () => {
  const watch = createDegradeWatch(degradeConfig({ TRACEFLEET_DEGRADE_WINDOW_MS: "1000" }));
  watch.finish(chat({ provider: "xai", http: 503, spanId: "old" }), "run", 1_000);
  watch.finish(chat({ provider: "xai", http: 503, spanId: "mid" }), "run", 1_100);
  watch.finish(chat({ provider: "xai", http: 503, spanId: "new" }), "run", 1_200);
  assert.equal(watch.findings(1_200).some((item) => item.classification === "provider"), true);
  const later = watch.findings(2_500);
  assert.equal(later.some((item) => item.classification === "provider"), false);
});

test("the grafana link pads the flagged window and keeps the trace id", () => {
  const link = degradationLink({ traceId: "abc", windowStart: 20_000, windowEnd: 25_000, padMs: 5_000 });
  const url = new URL(link);
  assert.equal(url.origin, "http://127.0.0.1:3001");
  assert.equal(url.pathname, "/d/tracefleet-replay");
  assert.equal(url.searchParams.get("var-traceId"), "abc");
  assert.equal(url.searchParams.get("from"), "15000");
  assert.equal(url.searchParams.get("to"), "30000");
  assert.equal(url.searchParams.get("var-spanId"), null);
});
