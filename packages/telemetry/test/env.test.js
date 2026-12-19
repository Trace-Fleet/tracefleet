import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadEnvFile, REPO_ENV_PATH } from "../src/env.js";

const dir = mkdtempSync(join(tmpdir(), "telemetry-env-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const FIXTURE = "SENTRY_DSN=fixture-dsn\nSENTRY_ENVIRONMENT=staging\n";

function writeFixture(name, contents = FIXTURE) {
  const path = join(dir, name);
  writeFileSync(path, contents);
  return path;
}

test("variables from the env file are loaded into the environment", () => {
  const env = {};
  loadEnvFile(writeFixture("loads.env"), env);
  assert.deepEqual(env, {
    SENTRY_DSN: "fixture-dsn",
    SENTRY_ENVIRONMENT: "staging",
  });
});

test("explicit environment variables win over the env file", () => {
  const env = { SENTRY_ENVIRONMENT: "production" };
  loadEnvFile(writeFixture("explicit.env"), env);
  assert.deepEqual(env, {
    SENTRY_DSN: "fixture-dsn",
    SENTRY_ENVIRONMENT: "production",
  });
});

test("an explicit empty variable also wins over the env file", () => {
  const env = { SENTRY_DSN: "" };
  loadEnvFile(writeFixture("empty.env"), env);
  assert.equal(env.SENTRY_DSN, "");
});

test("a missing env file leaves the environment unchanged", () => {
  const env = { SENTRY_ENVIRONMENT: "production" };
  loadEnvFile(join(dir, "absent.env"), env);
  assert.deepEqual(env, { SENTRY_ENVIRONMENT: "production" });
});

test("the default path is the .env beside the repository's pnpm-workspace.yaml", () => {
  assert.equal(REPO_ENV_PATH.endsWith("/.env"), true);
  assert.equal(existsSync(join(dirname(REPO_ENV_PATH), "pnpm-workspace.yaml")), true);
});
