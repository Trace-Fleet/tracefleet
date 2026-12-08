import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const agentRun = fileURLToPath(new URL("./agent-run", import.meta.url));
const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
const promptText = "do the lane work\n";
const FORBIDDEN = [
  "--dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "bypassPermissions",
  "danger-full-access",
  "--yolo",
];

const STUB = [
  "#!" + "/bin/sh",
  'if [ "${1:-}" = "--version" ]; then',
  "  printf '%s\\n' 9.9.9",
  "  exit 0",
  "fi",
  'if [ -n "${AGENT_RUN_STUB_ARGV:-}" ]; then',
  "  printf '%s\\0' \"$0\" \"$@\" > \"$AGENT_RUN_STUB_ARGV\"",
  "fi",
  'if [ -n "${AGENT_RUN_STUB_ENV:-}" ]; then',
  '  env > "$AGENT_RUN_STUB_ENV"',
  "fi",
  "mode=${AGENT_RUN_STUB_MODE:-ok}",
  'if [ "$mode" = hold ]; then',
  "  trap '' TERM INT HUP",
  "  printf '%s\\n' \"$$\" > \"${AGENT_RUN_STUB_PID:?}\"",
  "  while true; do",
  "    sleep 1",
  "  done",
  "fi",
  'if [ "$mode" = guard ]; then',
  "  out=${AGENT_RUN_STUB_OUT:?}",
  '  systemctl start example >"$out" 2>&1',
  "  printf '%s\\n' \"systemctl:$?\" >> \"$out\"",
  '  gh pr create >>"$out" 2>&1',
  "  printf '%s\\n' \"gh:$?\" >> \"$out\"",
  '  git push origin HEAD >>"$out" 2>&1',
  "  printf '%s\\n' \"push:$?\" >> \"$out\"",
  '  git remote set-url origin /tmp/agent-run-nope >>"$out" 2>&1',
  "  printf '%s\\n' \"set-url:$?\" >> \"$out\"",
  '  git config remote.origin.url >>"$out" 2>&1',
  "  printf '%s\\n' \"config:$?\" >> \"$out\"",
  '  curl https://example.invalid >>"$out" 2>&1',
  "  printf '%s\\n' \"curl:$?\" >> \"$out\"",
  '  wget https://example.invalid >>"$out" 2>&1',
  "  printf '%s\\n' \"wget:$?\" >> \"$out\"",
  '  sudo true >>"$out" 2>&1',
  "  printf '%s\\n' \"sudo:$?\" >> \"$out\"",
  '  git status >>"$out" 2>&1',
  "  printf '%s\\n' \"status:$?\" >> \"$out\"",
  '  git rev-parse --is-inside-work-tree >>"$out" 2>&1',
  "  printf '%s\\n' \"inside:$?\" >> \"$out\"",
  '  git -C "$PWD" rev-parse --is-inside-work-tree >>"$out" 2>&1',
  "  printf '%s\\n' \"dash-c:$?\" >> \"$out\"",
  "fi",
  'if [ "$mode" = edit ]; then',
  "  printf '%s\\n' committed > committed.txt",
  "  git add committed.txt || exit 1",
  "  git commit -m 'lane change' || exit 1",
  "  printf '%s\\n' dirty >> committed.txt",
  "fi",
  "prev=",
  'for arg in "$@"; do',
  '  if [ "$prev" = "-o" ]; then',
  "    printf '%s\\n' codex-ok > \"$arg\"",
  "  fi",
  "  prev=$arg",
  "done",
  "printf '%s\\n' '{\"type\":\"result\",\"result\":\"lane-ok\"}'",
  "exit 0",
  "",
].join("\n");

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function writeExec(path, body) {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function gitEnv() {
  return {
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    GIT_TERMINAL_PROMPT: "0",
  };
}

function initRepo(repo) {
  mkdirSync(dirname(repo), { recursive: true });
  const bare = join(dirname(repo), `${basename(repo)}-origin.git`);
  const env = { ...process.env, ...gitEnv() };
  const git = (args, cwd = repo) => {
    const result = spawnSync(realGit, args, { cwd, env, encoding: "utf8" });
    assert.equal(result.status, 0, `${args.join(" ")}\n${result.stderr}`);
    return result.stdout.trim();
  };
  const bareInit = spawnSync(realGit, ["init", "--bare", "-b", "main", bare], { encoding: "utf8" });
  assert.equal(bareInit.status, 0, bareInit.stderr);
  const repoInit = spawnSync(realGit, ["init", "-b", "main", repo], { env, encoding: "utf8" });
  assert.equal(repoInit.status, 0, repoInit.stderr);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test"]);
  git(["config", "commit.gpgsign", "false"]);
  writeFileSync(join(repo, "README.md"), "hi\n");
  git(["add", "README.md"]);
  git(["commit", "-m", "init"]);
  git(["remote", "add", "origin", bare]);
  git(["push", "-u", "origin", "HEAD:main"]);
  return { bare, git };
}

function installBins(bin) {
  mkdirSync(bin, { recursive: true });
  writeExec(join(bin, "git"), `#!/bin/sh\nexec ${shQuote(realGit)} "$@"\n`);
  writeExec(join(bin, "cli-stub"), STUB);
  for (const name of ["claude", "codex", "gemini"]) {
    symlinkSync("cli-stub", join(bin, name));
  }
}

function agentEnv(bin, root, extra = {}) {
  const env = {
    ...process.env,
    ...gitEnv(),
    PATH: `${bin}:${process.env.PATH}`,
    AGENT_RUN_ROOT: root,
    ...extra,
  };
  for (const key of [
    "AGENT_RUN_ENABLE_GEMINI",
    "AGENT_RUN_STUB_MODE",
    "AGENT_RUN_STUB_ENV",
    "AGENT_RUN_STUB_ARGV",
    "AGENT_RUN_STUB_OUT",
    "AGENT_RUN_STUB_PID",
  ]) {
    if (!Object.hasOwn(extra, key)) delete env[key];
  }
  return env;
}

function world(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agent-run-"));
  const repo = join(dir, "repo");
  const root = join(dir, "wt");
  const bin = join(dir, "bin");
  const prompt = join(dir, "prompt.md");
  installBins(bin);
  const repoInfo = initRepo(repo);
  writeFileSync(prompt, promptText);
  const env = agentEnv(bin, root, extra);
  return {
    dir,
    repo,
    root,
    bin,
    prompt,
    env,
    bare: repoInfo.bare,
    cwd: repo,
    cleanup() {
      spawnSync(agentRun, ["stop-all"], { cwd: repo, env, encoding: "utf8" });
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function runAgent(args, { cwd, env }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(agentRun, args, { cwd, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (status) => resolveRun({ status, stdout, stderr }));
  });
}

function field(stdout, name) {
  const prefix = `${name}: `;
  const line = stdout.split("\n").find((item) => item.startsWith(prefix));
  assert.ok(line, stdout);
  return line.slice(prefix.length);
}

function assertSafe(argv) {
  for (const arg of argv) {
    if (arg === promptText) continue;
    for (const flag of FORBIDDEN) assert.equal(arg.includes(flag), false, flag);
    assert.equal(arg.includes("dangerously"), false, arg);
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

async function readWhen(path, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(path)) return readFileSync(path, "utf8");
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
  }
  throw new Error(`timed out waiting for ${path}`);
}

async function waitDead(pid, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!alive(pid)) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
  }
  throw new Error(`pid ${pid} still alive`);
}

function commitCount(bare) {
  const result = spawnSync(realGit, ["-C", bare, "rev-list", "--count", "main"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("dry-run prints argv with no forbidden flags", async () => {
  const ctx = world();
  try {
    const claude = await runAgent(["run", "claude", "lane", ctx.prompt, "--dry-run"], ctx);
    assert.equal(claude.status, 0, claude.stderr);
    assert.equal(existsSync(ctx.root), false);
    assert.equal(claude.stdout.startsWith("dry-run\n"), true);
    assert.equal(field(claude.stdout, "branch"), "claude/lane");
    assert.equal(field(claude.stdout, "worktree"), join(ctx.root, "lane"));
    assert.match(field(claude.stdout, "evidence"), /\/lane-\d{8}T\d{6,}Z$/);
    assert.match(claude.stdout, /^guard: systemctl gh git curl wget sudo$/m);
    assert.match(claude.stdout, /guard-blocks: push, remote set-url, config remote\.\*/);
    const argv = JSON.parse(field(claude.stdout, "argv"));
    assertSafe(argv);
    assert.equal(argv[argv.indexOf("--permission-mode") + 1], "acceptEdits");
    assert.equal(argv[argv.indexOf("--permission-prompts") + 1], "none");
    assert.equal(argv[argv.indexOf("--output-format") + 1], "stream-json");
    assert.equal(argv.includes("--verbose"), true);
    const allowed = argv[argv.indexOf("--allowedTools") + 1];
    const denied = argv[argv.indexOf("--disallowedTools") + 1];
    assert.equal(allowed.includes("Bash(git commit*)"), true);
    assert.equal(allowed.includes("Bash(pnpm test*)"), true);
    assert.equal(allowed.includes("Bash(mise exec*)"), true);
    for (const piece of [
      "Bash(git push*)",
      "Bash(systemctl*)",
      "**/.env",
      "**/todos.md",
      "**/mise.toml",
      "~/.config/**",
      "WebFetch",
      "WebSearch",
    ]) {
      assert.equal(denied.includes(piece), true, piece);
    }
    const branch = spawnSync(realGit, ["-C", ctx.repo, "show-ref", "--verify", "--quiet", "refs/heads/claude/lane"]);
    assert.notEqual(branch.status, 0);

    const codex = await runAgent(["run", "codex", "lane", ctx.prompt, "--dry-run"], ctx);
    assert.equal(codex.status, 0, codex.stderr);
    const codexArgv = JSON.parse(field(codex.stdout, "argv"));
    assertSafe(codexArgv);
    assert.equal(codexArgv[codexArgv.indexOf("--sandbox") + 1], "workspace-write");
    assert.equal(codexArgv.includes('approval_policy="never"'), true);
    assert.equal(codexArgv.includes("sandbox_workspace_write.network_access=false"), true);
    assert.equal(codexArgv.includes("--dangerously-bypass-approvals-and-sandbox"), false);
    assert.equal(codexArgv[codexArgv.indexOf("-C") + 1], join(ctx.root, "lane"));
    assert.equal(codexArgv[codexArgv.indexOf("-o") + 1].endsWith("/last-message.md"), true);
    assert.equal(codexArgv.at(-1), promptText);
    assert.equal(existsSync(ctx.root), false);
  } finally {
    ctx.cleanup();
  }
});

test("slug must match the lane pattern", async () => {
  const ctx = world();
  try {
    for (const slug of ["", "Bad", "-a", "a_b", "A", "a".repeat(42)]) {
      const result = await runAgent(["run", "claude", slug, ctx.prompt, "--dry-run"], ctx);
      assert.equal(result.status, 2, slug);
      assert.match(result.stderr, /invalid slug/);
    }
    const ok = await runAgent(["run", "claude", `a${"b".repeat(40)}`, ctx.prompt, "--dry-run"], ctx);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(existsSync(ctx.root), false);
  } finally {
    ctx.cleanup();
  }
});

test("gemini is not in rotation unless enabled and installed", async () => {
  const ctx = world();
  try {
    const denied = await runAgent(["run", "gemini", "lane", ctx.prompt, "--dry-run"], ctx);
    assert.equal(denied.status, 2);
    assert.match(denied.stderr, /not in rotation/);
    const nodeDir = dirname(process.execPath);
    const missing = await runAgent(["run", "gemini", "lane", ctx.prompt, "--dry-run"], {
      cwd: ctx.repo,
      env: agentEnv(ctx.bin, ctx.root, {
        PATH: `${nodeDir}:/usr/bin:/bin`,
        AGENT_RUN_ENABLE_GEMINI: "1",
      }),
    });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /not in rotation/);

    const enabledEnv = agentEnv(ctx.bin, ctx.root, { AGENT_RUN_ENABLE_GEMINI: "1" });
    const enabled = await runAgent(["run", "gemini", "review", ctx.prompt], {
      cwd: ctx.repo,
      env: enabledEnv,
    });
    assert.equal(enabled.status, 0, enabled.stderr);
    const evidence = field(enabled.stdout, "evidence");
    const code = await readWhen(join(evidence, "exit-code"));
    assert.equal(code, "0\n");
    const argv = JSON.parse(readFileSync(join(evidence, "command.txt"), "utf8"));
    assertSafe(argv);
    assert.equal(argv.includes("--sandbox"), true);
    assert.equal(argv[argv.indexOf("--approval-mode") + 1], "plan");
    assert.equal(argv.includes("--yolo"), false);
    assert.equal(readFileSync(join(evidence, "last-message.md"), "utf8").includes("lane-ok"), true);
  } finally {
    ctx.cleanup();
  }
});

test("refuses an existing path, an existing branch, and the primary checkout", async () => {
  const ctx = world();
  try {
    mkdirSync(join(ctx.root, "taken"), { recursive: true });
    const pathHit = await runAgent(["run", "claude", "taken", ctx.prompt], ctx);
    assert.equal(pathHit.status, 2);
    assert.match(pathHit.stderr, /path exists/);

    const branch = spawnSync(realGit, ["-C", ctx.repo, "branch", "codex/fresh"], { encoding: "utf8" });
    assert.equal(branch.status, 0, branch.stderr);
    const shown = spawnSync(realGit, ["-C", ctx.repo, "show-ref", "--verify", "--quiet", "refs/heads/codex/fresh"], { encoding: "utf8" });
    assert.equal(shown.status, 0, shown.stderr);
    const branchHit = await runAgent(["run", "codex", "fresh", ctx.prompt], ctx);
    assert.equal(branchHit.status, 2, branchHit.stderr);
    assert.match(branchHit.stderr, /branch exists: codex\/fresh/);
    assert.equal(existsSync(join(ctx.root, "fresh")), false);

    const primaryRoot = join(ctx.dir, "primary-root");
    const primaryRepo = join(primaryRoot, "primary");
    initRepo(primaryRepo);
    const primary = await runAgent(["run", "claude", "primary", ctx.prompt], {
      cwd: primaryRepo,
      env: agentEnv(ctx.bin, primaryRoot),
    });
    assert.equal(primary.status, 2, primary.stderr);
    assert.match(primary.stderr, /primary checkout/);
  } finally {
    ctx.cleanup();
  }
});

test("run writes the evidence folder and strips secrets", async () => {
  const argvFile = join(tmpdir(), `agent-run-argv-${process.pid}`);
  const envFile = join(tmpdir(), `agent-run-env-${process.pid}`);
  const ctx = world({
    AGENT_RUN_STUB_ARGV: argvFile,
    AGENT_RUN_STUB_ENV: envFile,
    GITHUB_TOKEN: "token-value-xyz",
    AWS_SECRET_ACCESS_KEY: "secret-value-xyz",
    API_KEY: "key-value-xyz",
    DATABASE_PASSWORD: "password-value-xyz",
    SENTRY_DSN: "dsn-value-xyz",
    KEEP_VISIBLE: "keep-value-xyz",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.quotepath",
    GIT_CONFIG_VALUE_0: "false",
  });
  try {
    const result = await runAgent(["run", "claude", "lane", ctx.prompt], ctx);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.includes("token-value-xyz"), false);
    assert.equal(result.stderr.includes("secret-value-xyz"), false);
    assert.equal(result.stderr.includes("GITHUB_TOKEN"), true);
    assert.equal(result.stderr.includes("SENTRY_DSN"), true);
    const evidence = field(result.stdout, "evidence");
    assert.equal(field(result.stdout, "branch"), "claude/lane");
    assert.equal(field(result.stdout, "worktree"), join(ctx.root, "lane"));
    const code = await readWhen(join(evidence, "exit-code"));
    assert.equal(code, "0\n");
    assert.equal(readFileSync(join(evidence, "prompt.md"), "utf8"), promptText);
    const command = readFileSync(join(evidence, "command.txt"), "utf8");
    assert.equal(command.endsWith("\n"), true);
    assert.equal(command.slice(0, -1).includes("\n"), false);
    const argv = JSON.parse(command);
    assertSafe(argv);
    assert.equal(argv[argv.indexOf("--permission-mode") + 1], "acceptEdits");
    const versions = readFileSync(join(evidence, "versions.txt"), "utf8");
    assert.match(versions, /^cli=claude$/m);
    assert.match(versions, /^version=9\.9\.9$/m);
    assert.match(versions, /^head=[0-9a-f]{40}$/m);
    assert.match(versions, /^base=[0-9a-f]{40}$/m);
    assert.equal(readFileSync(join(evidence, "last-message.md"), "utf8"), "lane-ok\n");
    assert.match(readFileSync(join(evidence, "run.log"), "utf8"), /"type":"result"/);
    assert.equal(readFileSync(join(evidence, "pid"), "utf8").trim(), field(result.stdout, "pid"));
    for (const name of ["systemctl", "gh", "git", "curl", "wget", "sudo"]) {
      const info = statSync(join(evidence, "guard-bin", name));
      assert.equal(info.isFile(), true, name);
      assert.equal((info.mode & 0o111) !== 0, true, name);
    }
    assert.equal(existsSync(join(evidence, "guard.log")), true);
    const stripped = readFileSync(join(evidence, "stripped-env.txt"), "utf8");
    for (const name of [
      "GITHUB_TOKEN",
      "AWS_SECRET_ACCESS_KEY",
      "API_KEY",
      "DATABASE_PASSWORD",
      "SENTRY_DSN",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_KEY_0",
      "GIT_CONFIG_VALUE_0",
    ]) {
      assert.equal(stripped.includes(name), true, name);
    }
    assert.equal(stripped.includes("value-xyz"), false);
    assert.equal(stripped.includes("core.quotepath"), false);
    const dumped = readFileSync(envFile, "utf8");
    assert.equal(dumped.includes("keep-value-xyz"), true);
    assert.equal(dumped.includes("token-value-xyz"), false);
    assert.equal(dumped.includes("secret-value-xyz"), false);
    assert.equal(dumped.includes("key-value-xyz"), false);
    assert.equal(dumped.includes("password-value-xyz"), false);
    assert.equal(dumped.includes("dsn-value-xyz"), false);
    assert.equal(dumped.includes("GITHUB_TOKEN="), false);
    assert.equal(dumped.includes("GIT_CONFIG_KEY_0="), false);
    assert.equal(dumped.includes("GIT_CONFIG_VALUE_0="), false);
    assert.equal(dumped.includes("core.quotepath"), false);
    const executed = readFileSync(argvFile, "utf8");
    assert.equal(executed.includes("acceptEdits"), true);
    assert.equal(executed.includes("--yolo"), false);
    assert.equal(executed.includes("--dangerously-skip-permissions"), false);
    assert.equal(executed.includes("bypassPermissions"), false);
    assert.equal(commitCount(ctx.bare), "1");
  } finally {
    ctx.cleanup();
    rmSync(argvFile, { force: true });
    rmSync(envFile, { force: true });
  }
});

test("guard stubs block systemctl, gh, and git push while normal git works", async () => {
  const out = join(tmpdir(), `agent-run-guard-${process.pid}`);
  const ctx = world({
    AGENT_RUN_STUB_MODE: "guard",
    AGENT_RUN_STUB_OUT: out,
  });
  try {
    const before = spawnSync(realGit, ["-C", ctx.repo, "remote", "get-url", "origin"], { encoding: "utf8" });
    assert.equal(before.status, 0, before.stderr);
    const result = await runAgent(["run", "claude", "guard", ctx.prompt], ctx);
    assert.equal(result.status, 0, result.stderr);
    const evidence = field(result.stdout, "evidence");
    const code = await readWhen(join(evidence, "exit-code"));
    assert.equal(code, "0\n", readFileSync(join(evidence, "run.log"), "utf8"));
    const guardLog = readFileSync(join(evidence, "guard.log"), "utf8");
    assert.match(guardLog, /blocked: systemctl/);
    assert.match(guardLog, /blocked: gh/);
    assert.match(guardLog, /blocked: curl/);
    assert.match(guardLog, /blocked: wget/);
    assert.match(guardLog, /blocked: sudo/);
    assert.match(guardLog, /blocked: git push/);
    assert.match(guardLog, /blocked: git set-url/);
    assert.match(guardLog, /blocked: git config/);
    const probe = readFileSync(out, "utf8");
    for (const line of ["systemctl:1", "gh:1", "push:1", "set-url:1", "config:1", "curl:1", "wget:1", "sudo:1", "status:0", "inside:0", "dash-c:0"]) {
      assert.equal(probe.includes(line), true, `${line}\n${probe}\n${guardLog}`);
    }
    assert.match(probe, /\ntrue\n/);
    const after = spawnSync(realGit, ["-C", ctx.repo, "remote", "get-url", "origin"], { encoding: "utf8" });
    assert.equal(after.stdout, before.stdout);
    assert.equal(commitCount(ctx.bare), "1");
  } finally {
    ctx.cleanup();
    rmSync(out, { force: true });
  }
});

test("a second run is refused while one is live", async () => {
  const pidFile = join(tmpdir(), `agent-run-pid-${process.pid}-live`);
  const ctx = world({
    AGENT_RUN_STUB_MODE: "hold",
    AGENT_RUN_STUB_PID: pidFile,
  });
  try {
    const first = await runAgent(["run", "claude", "hold", ctx.prompt], ctx);
    assert.equal(first.status, 0, first.stderr);
    const stubPid = Number((await readWhen(pidFile)).trim());
    assert.equal(alive(stubPid), true);
    const second = await runAgent(["run", "codex", "other", ctx.prompt], ctx);
    assert.equal(second.status, 2, second.stderr);
    assert.match(second.stderr, /already active/);
    assert.equal(existsSync(join(ctx.root, "other")), false);
    const status = await runAgent(["status", "hold"], ctx);
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /running pid=/);
  } finally {
    ctx.cleanup();
    rmSync(pidFile, { force: true });
  }
});

test("collect writes a draft body and the diff without pushing", async () => {
  const ctx = world({ AGENT_RUN_STUB_MODE: "edit" });
  try {
    const result = await runAgent(["run", "claude", "edit", ctx.prompt], ctx);
    assert.equal(result.status, 0, result.stderr);
    const evidence = field(result.stdout, "evidence");
    const code = await readWhen(join(evidence, "exit-code"));
    assert.equal(code, "0\n", readFileSync(join(evidence, "run.log"), "utf8"));
    const collected = await runAgent(["collect", "edit"], ctx);
    assert.equal(collected.status, 0, collected.stderr);
    const body = readFileSync(join(evidence, "pr-body.md"), "utf8");
    assert.match(body, /^## Summary$/m);
    assert.match(body, /^\(fill in\)$/m);
    assert.match(body, new RegExp(evidence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(body, /^Generated-by: claude 9\.9\.9$/m);
    const diff = readFileSync(join(evidence, "diff.patch"), "utf8");
    assert.match(diff, /committed/);
    assert.match(diff, /dirty/);
    assert.match(readFileSync(join(evidence, "commits.txt"), "utf8"), /lane change/);
    assert.match(readFileSync(join(evidence, "status.txt"), "utf8"), /committed\.txt/);
    assert.equal(existsSync(join(evidence, "guard.log")), true);
    assert.equal(commitCount(ctx.bare), "1");
    const again = await runAgent(["collect", "edit"], ctx);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(readFileSync(join(evidence, "pr-body.md"), "utf8"), body);
  } finally {
    ctx.cleanup();
  }
});

test("stop-all kills a live stub", async () => {
  const pidFile = join(tmpdir(), `agent-run-pid-${process.pid}-stop`);
  const ctx = world({
    AGENT_RUN_STUB_MODE: "hold",
    AGENT_RUN_STUB_PID: pidFile,
  });
  try {
    const started = await runAgent(["run", "codex", "hold", ctx.prompt], ctx);
    assert.equal(started.status, 0, started.stderr);
    const stubPid = Number((await readWhen(pidFile)).trim());
    assert.equal(alive(stubPid), true);
    const stopped = await runAgent(["stop-all"], ctx);
    assert.equal(stopped.status, 0, stopped.stderr);
    assert.match(stopped.stdout, /SIGTERM/);
    assert.match(stopped.stdout, /SIGKILL/);
    await waitDead(stubPid);
    const status = await runAgent(["status"], ctx);
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /stopped/);
    const quiet = await runAgent(["stop-all"], ctx);
    assert.equal(quiet.status, 0, quiet.stderr);
    assert.match(quiet.stdout, /no live runs/);
  } finally {
    ctx.cleanup();
    rmSync(pidFile, { force: true });
  }
});

test("codex run stays sandboxed and writes last-message", async () => {
  const ctx = world();
  try {
    const result = await runAgent(["run", "codex", "tool", ctx.prompt], ctx);
    assert.equal(result.status, 0, result.stderr);
    const evidence = field(result.stdout, "evidence");
    assert.equal(field(result.stdout, "branch"), "codex/tool");
    const code = await readWhen(join(evidence, "exit-code"));
    assert.equal(code, "0\n");
    const argv = JSON.parse(readFileSync(join(evidence, "command.txt"), "utf8"));
    assertSafe(argv);
    assert.equal(argv[argv.indexOf("--sandbox") + 1], "workspace-write");
    assert.equal(argv.includes("sandbox_workspace_write.network_access=false"), true);
    assert.equal(argv.includes("--dangerously-bypass-approvals-and-sandbox"), false);
    assert.equal(readFileSync(join(evidence, "last-message.md"), "utf8"), "codex-ok\n");
    assert.equal(commitCount(ctx.bare), "1");
  } finally {
    ctx.cleanup();
  }
});
