import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const demoDir = fileURLToPath(new URL(".", import.meta.url));

export const repoRoot = resolve(demoDir, "../../..");

export function tracefleetStateDir(env = process.env) {
  if (env.TRACEFLEET_STATE_DIR) return resolve(env.TRACEFLEET_STATE_DIR);
  const home = env.HOME || homedir();
  const base = env.XDG_STATE_HOME ? resolve(env.XDG_STATE_HOME) : join(home, ".local", "state");
  return join(base, "tracefleet");
}

export function assertOutsideRepo(dir) {
  const abs = resolve(dir);
  const rel = relative(repoRoot, abs);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    throw new Error(`refusing to write inside the repo: ${abs}`);
  }
  return abs;
}

export function assertLoopback(endpoint, scheme = "http") {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("bad endpoint: not a valid URL");
  }
  if (url.username || url.password) throw new Error("endpoint must not contain credentials");
  if (url.protocol !== `${scheme}:` && url.protocol !== `${scheme}s:`) {
    throw new Error(`endpoint must be ${scheme}(s): ${endpoint}`);
  }
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
    throw new Error(`endpoint must be loopback: ${endpoint}`);
  }
  return url;
}

export async function fetchLoopback(endpoint, init = {}) {
  const url = assertLoopback(endpoint);
  return fetch(url, { ...init, redirect: "error" }); // nosemgrep: agentguard.js-ssrf-fetch -- assertLoopback allows only 127.0.0.1 and localhost
}
