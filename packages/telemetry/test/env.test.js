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

test("a leading UTF-8 BOM is stripped before parsing", () => {
  const env = {};
  loadEnvFile(writeFixture("bom.env", `\uFEFF${FIXTURE}`), env);
  assert.deepEqual(env, {
    SENTRY_DSN: "fixture-dsn",
    SENTRY_ENVIRONMENT: "staging",
  });
});

test("empty unquoted values with trailing spaces or tabs stay empty and do not swallow the next line", () => {
  const env = {};
  const contents = "SENTRY_DSN=   \nSENTRY_ENVIRONMENT=development\nEMPTY_TAB=\t\t\nAFTER_TAB=ok\n";
  loadEnvFile(writeFixture("trailing-ws.env", contents), env);
  assert.deepEqual(env, {
    SENTRY_DSN: "",
    SENTRY_ENVIRONMENT: "development",
    EMPTY_TAB: "",
    AFTER_TAB: "ok",
  });
});

for (const quote of ['"', "'", "`"]) {
  test(`an unclosed ${quote} quote does not hide later empty values`, () => {
    const env = {};
    const contents = `BROKEN=${quote}unclosed\nSENTRY_DSN=   \nSENTRY_ENVIRONMENT=development\n`;
    loadEnvFile(writeFixture(`unclosed-${quote.charCodeAt(0)}.env`, contents), env);
    assert.deepEqual(env, {
      BROKEN: `${quote}unclosed`,
      SENTRY_DSN: "",
      SENTRY_ENVIRONMENT: "development",
    });
  });
}

const QUOTE_EDGES = [
  ["a backslash does not escape the closing quote", 'A="val\\"\nB=   \nC=after\n', { A: "val\\", B: "", C: "after" }],
  ["a different quote kind inside a multiline value", "A=`it's \"x\nKEY=   \nend`\nB=   \nC=after\n", { A: "it's \"x\nKEY=   \nend", B: "", C: "after" }],
  ["a quote inside a comment line", '# A="x\nB=   \nC=after\n', { B: "", C: "after" }],
  ["a quote after an inline comment", 'A=val # "x\nB=   \nC=after\n', { A: "val", B: "", C: "after" }],
  ["a quote in the middle of an unquoted value", 'A=ab"c\nB=   \nC=after\n', { A: 'ab"c', B: "", C: "after" }],
];

for (const [name, contents, expected] of QUOTE_EDGES) {
  test(`${name} matches parseEnv and keeps later empty values empty`, () => {
    const env = {};
    loadEnvFile(writeFixture(`edge-${QUOTE_EDGES.findIndex(([n]) => n === name)}.env`, contents), env);
    assert.deepEqual(env, expected);
  });
}

for (const quote of ['"', "'"]) {
  test(`a ${quote}-quoted multiline value keeps a KEY= line with trailing spaces verbatim`, () => {
    const env = {};
    const contents = `MULTI=${quote}line1\nKEY=   \nline3${quote}\nSENTRY_DSN=   \nAFTER=ok\n`;
    loadEnvFile(writeFixture(`multiline-${quote === '"' ? "double" : "single"}.env`, contents), env);
    assert.deepEqual(env, {
      MULTI: "line1\nKEY=   \nline3",
      SENTRY_DSN: "",
      AFTER: "ok",
    });
  });
}
