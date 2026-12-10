import { execFileSync } from "node:child_process";

const REVISION = "vcs.ref.head.revision";
const REPOSITORY = "vcs.repository.url.full";
const HASH = "artifact.hash";
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const VERSION_KEYS = [REVISION, REPOSITORY, HASH];

function git(dir, args) {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  try {
    const out = execFileSync("git", args, {
      cwd: dir,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    const text = out.trim();
    if (text.length === 0 || text.includes("\n")) return null;
    return text;
  } catch {
    return null;
  }
}

function repositoryUrl(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length === 0 || text.length > 512) return null;
  if (/[\s"'<>\\]/.test(text)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    let url;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname) return null;
    return url.href;
  }
  const scp = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9_.\-/]+)$/.exec(text);
  if (!scp) return null;
  if (scp[2].includes("..") || scp[2].startsWith("/") || scp[2].includes("@")) return null;
  return text;
}

export function readWorktree(dir) {
  if (typeof dir !== "string" || dir.length === 0) return {};
  const revision = git(dir, ["rev-parse", "--verify", "HEAD"]);
  if (!SHA.test(revision ?? "")) return {};
  const stamp = { [REVISION]: revision };
  const url = repositoryUrl(git(dir, ["remote", "get-url", "origin"]));
  if (url) stamp[REPOSITORY] = url;
  return stamp;
}

function chiefOf(spans) {
  return spans.find((span) => span?.kind === "agent" && span.attributes?.["gen_ai.agent.name"] === "chief-of-staff")
    ?? spans.find((span) => span && (span.parentSpanId == null || span.parentSpanId === ""));
}

function hasVersion(attributes) {
  if (!attributes || typeof attributes !== "object") return false;
  return VERSION_KEYS.some((key) => typeof attributes[key] === "string" && attributes[key].length > 0);
}

function fillMissing(target, fields) {
  for (const [key, value] of Object.entries(fields)) {
    if (target[key] == null || target[key] === "") target[key] = value;
  }
}

function stampFields(stamp) {
  const fields = {};
  if (SHA.test(stamp?.[REVISION] ?? "")) fields[REVISION] = stamp[REVISION];
  const url = repositoryUrl(stamp?.[REPOSITORY]);
  if (url) fields[REPOSITORY] = url;
  return fields;
}

export function withWorktreeResource(base, stamped) {
  const out = base && typeof base === "object" ? { ...base } : {};
  const revision = stamped?.[REVISION];
  const url = repositoryUrl(stamped?.[REPOSITORY]);
  if (SHA.test(revision ?? "") && (out[REVISION] == null || out[REVISION] === "")) out[REVISION] = revision;
  if (url && (out[REPOSITORY] == null || out[REPOSITORY] === "")) out[REPOSITORY] = url;
  return out;
}

export function applyWorktreeStamp(spans, stamp) {
  const list = Array.isArray(spans) ? spans : [];
  const fields = stampFields(stamp);
  if (Object.keys(fields).length === 0) return list;
  const root = chiefOf(list);
  if (!root) return list;
  if (!root.attributes || typeof root.attributes !== "object") root.attributes = {};
  fillMissing(root.attributes, fields);
  const resource = root.resource && typeof root.resource === "object" ? { ...root.resource } : {};
  fillMissing(resource, fields);
  root.resource = resource;
  for (const span of list) {
    for (const link of span?.links ?? []) {
      if (!link || typeof link !== "object") continue;
      if (!link.attributes || typeof link.attributes !== "object") link.attributes = {};
      if (hasVersion(link.attributes)) continue;
      fillMissing(link.attributes, fields);
    }
  }
  return list;
}
