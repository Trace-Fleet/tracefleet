import { test } from "node:test";
import assert from "node:assert/strict";
import { initSentry } from "../src/index.js";

test("Sentry stays disabled without a DSN", () => {
  assert.deepEqual(initSentry({ env: {} }), { enabled: false, reason: "SENTRY_DSN not set" });
});

test("blank DSN counts as unset", () => {
  assert.equal(initSentry({ env: { SENTRY_DSN: "   " } }).enabled, false);
});
