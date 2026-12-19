import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const REPO_ENV_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));

const ASSIGNMENT = /^([ \t]*(?:export[ \t]+)?[^=#\r\n]+=)[ \t]*(.*)$/;
const QUOTES = new Set(['"', "'", "`"]);

function normalizeEnvText(raw) {
  let openQuote = null;
  return raw
    .replace(/^\uFEFF/, "")
    .split("\n")
    .map((line) => {
      if (openQuote) {
        if (line.includes(openQuote)) openQuote = null;
        return line;
      }
      const match = ASSIGNMENT.exec(line);
      if (!match) return line;
      const [, head, value] = match;
      if (value === "" || value === "\r") return head + value;
      if (QUOTES.has(value[0]) && !value.slice(1).includes(value[0])) openQuote = value[0];
      return line;
    })
    .join("\n");
}

export function loadEnvFile(path = REPO_ENV_PATH, env = process.env) {
  if (!existsSync(path)) return;
  for (const [key, value] of Object.entries(parseEnv(normalizeEnvText(readFileSync(path, "utf8"))))) {
    if (!Object.hasOwn(env, key)) env[key] = value;
  }
}
