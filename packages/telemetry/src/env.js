import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const REPO_ENV_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));

export function loadEnvFile(path = REPO_ENV_PATH, env = process.env) {
  if (!existsSync(path)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) {
    if (!Object.hasOwn(env, key)) env[key] = value;
  }
}
