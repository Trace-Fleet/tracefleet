import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const REPO_ENV_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));

const ASSIGNMENT = /^([ \t]*(?:export[ \t]+)?[^=#\r\n]+=)[ \t]*(.*)$/;
const QUOTES = new Set(['"', "'", "`"]);

function normalizeEnvText(raw) {
  const lines = raw.replace(/^\uFEFF/, "").split("\n");
  let openQuote = null;
  return lines
    .map((line, index) => {
      if (openQuote) {
        if (line.includes(openQuote)) openQuote = null;
        return line;
      }
      const match = ASSIGNMENT.exec(line);
      if (!match) return line;
      const [, head, value] = match;
      if (value === "" || value === "\r") return head + value;
      const quote = value[0];
      const spansLines =
        QUOTES.has(quote) &&
        !value.slice(1).includes(quote) &&
        lines.slice(index + 1).some((next) => next.includes(quote));
      if (spansLines) openQuote = quote;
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
