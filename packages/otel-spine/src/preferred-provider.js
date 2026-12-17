import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const PROVIDER_IDS = ["anthropic", "xai", "openai", "google"];
export const PREFERRED_PROVIDER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const PROVIDERS = new Set(PROVIDER_IDS);

function none(reason, path) {
  return { status: "none", reason, path };
}

function isProvider(value) {
  return typeof value === "string" && PROVIDERS.has(value);
}

function optionalText(value) {
  return typeof value === "string" ? value : null;
}

export function preferredProviderPath(env = process.env) {
  const override = env.TRACEFLEET_PREFERRED_PROVIDER_FILE;
  if (typeof override === "string" && override !== "") return resolve(override);
  const home = env.HOME || homedir();
  const base = env.XDG_STATE_HOME ? resolve(env.XDG_STATE_HOME) : join(home, ".local", "state");
  return join(base, "tracefleet", "preferred-provider.json");
}

export function readPreferredProvider(env = process.env, { now = Date.now() } = {}) {
  const path = preferredProviderPath(env);
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return none("missing", path);
    return none("invalid", path);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return none("invalid", path);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return none("invalid", path);
  if (value.version !== 1) return none("invalid", path);
  if (!isProvider(value.provider)) return none("invalid", path);
  if (value.from != null && !isProvider(value.from)) return none("invalid", path);
  if (typeof value.setAt !== "string" || value.setAt === "") return none("invalid", path);
  const setAtMs = Date.parse(value.setAt);
  if (!Number.isFinite(setAtMs)) return none("invalid", path);
  if (now - setAtMs > PREFERRED_PROVIDER_MAX_AGE_MS) return none("stale", path);
  return {
    status: "honored",
    provider: value.provider,
    from: value.from == null ? null : value.from,
    setAt: value.setAt,
    source: optionalText(value.source),
    reason: optionalText(value.reason),
    path,
  };
}

export function chooseDelegation({ explicit = null, preference, fallback }) {
  if (isProvider(explicit)) {
    return { provider: explicit, choice: "caller", preference };
  }
  if (preference?.status === "honored" && isProvider(preference.provider)) {
    return { provider: preference.provider, choice: "preferred", preference };
  }
  return { provider: fallback, choice: "default", preference };
}

export function liveBackendForChoice({
  explicitBackend = null,
  choice,
  grokAvailable = false,
  fallbackBackend,
} = {}) {
  if (explicitBackend === "grok" || explicitBackend === "fixture") return explicitBackend;
  const fallback = fallbackBackend ?? (grokAvailable ? "grok" : "fixture");
  if (!choice || choice.choice === "default") return fallback;
  if (choice.provider === "xai") return grokAvailable ? "grok" : "fixture";
  if (isProvider(choice.provider)) return "fixture";
  return fallback;
}

export function preferredSpanAttributes(preference) {
  if (preference?.status === "honored" && isProvider(preference.provider)) {
    const attributes = { "tracefleet.preferred_provider": preference.provider };
    if (typeof preference.source === "string" && preference.source !== "") {
      attributes["tracefleet.preferred_provider.source"] = preference.source;
    }
    return attributes;
  }
  const reason = preference?.reason === "stale" || preference?.reason === "invalid" || preference?.reason === "missing"
    ? preference.reason
    : "invalid";
  return { "tracefleet.preferred_provider.ignored": reason };
}

export function selectLiveDelegation({
  explicitBackend = null,
  env = process.env,
  now = Date.now(),
  grokAvailable = false,
} = {}) {
  const preference = readPreferredProvider(env, { now });
  if (explicitBackend === "grok" || explicitBackend === "fixture") {
    const provider = explicitBackend === "grok"
      ? "xai"
      : (preference.status === "honored" && preference.provider !== "xai" ? preference.provider : "xai");
    return {
      preference,
      choice: { provider, choice: "caller", preference },
      backend: explicitBackend,
    };
  }
  const choice = chooseDelegation({
    explicit: null,
    preference,
    fallback: "xai",
  });
  const backend = liveBackendForChoice({
    explicitBackend: null,
    choice,
    grokAvailable,
    fallbackBackend: grokAvailable ? "grok" : "fixture",
  });
  return { preference, choice, backend };
}
