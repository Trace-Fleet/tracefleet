#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SECRET_RE = /TOKEN|SECRET|KEY|PASSWORD|DSN/i;
const SHA_RE = /^[0-9a-f]{40}$/;
const CLIS = ["claude", "codex", "gemini"];
const FORBIDDEN = [
  "--dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "bypassPermissions",
  "danger-full-access",
  "--yolo",
];
const GUARD_NAMES = ["systemctl", "gh", "curl", "wget", "sudo"];
const STOP_GRACE_MS = 400;
const ALLOW = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(git status*)",
  "Bash(git diff*)",
  "Bash(git log*)",
  "Bash(git show*)",
  "Bash(git rev-parse*)",
  "Bash(git add*)",
  "Bash(git commit*)",
  "Bash(pnpm test*)",
  "Bash(pnpm -r run test*)",
  "Bash(node*)",
  "Bash(bash -n*)",
  "Bash(chmod*)",
  "Bash(ls*)",
  "Bash(cat*)",
  "Bash(grep*)",
  "Bash(sed -n*)",
  "Bash(mkdir*)",
  "Bash(mktemp*)",
  "Bash(mise exec*)",
  "Bash(shellcheck*)",
];
const DENY = [
  "Bash(systemctl*)",
  "Bash(*systemctl*)",
  "Bash(git push*)",
  "Bash(*git push*)",
  "Bash(gh *)",
  "Bash(*gh pr*)",
  "Bash(git worktree*)",
  "Bash(git remote*)",
  "Bash(git config*)",
  "Bash(pnpm install*)",
  "Bash(pnpm i *)",
  "Bash(pnpm add*)",
  "Bash(pnpm dlx*)",
  "Bash(npm install*)",
  "Bash(npm i *)",
  "Bash(npx*)",
  "Bash(mise install*)",
  "Bash(pacman*)",
  "Bash(yay*)",
  "Bash(paru*)",
  "Bash(curl*)",
  "Bash(wget*)",
  "Bash(sudo*)",
  "Read(**/.env)",
  "Read(**/.env.*)",
  "Read(**/todos.md)",
  "Read(~/.config/**)",
  "Edit(**/.env)",
  "Edit(**/.env.*)",
  "Edit(**/todos.md)",
  "Edit(~/.config/**)",
  "Write(**/.env)",
  "Write(**/.env.*)",
  "Write(**/todos.md)",
  "Write(~/.config/**)",
  "Edit(**/mise.toml)",
  "Edit(~/.local/share/mise/**)",
  "Write(**/mise.toml)",
  "Write(~/.local/share/mise/**)",
  "WebFetch",
  "WebSearch",
];

class AgentRunError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}

function die(message, code = 2) {
  throw new AgentRunError(message, code);
}

function usage() {
  die(`usage:
agent-run run <claude|codex|gemini> <slug> <prompt-file> [--dry-run]
agent-run status [<slug>]
agent-run collect <slug>
agent-run stop-all`);
}

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function delay(ms) {
  return new Promise((resolveWait) => {
    setTimeout(resolveWait, ms);
  });
}

function executableOnPath(name, pathEnv = process.env.PATH || "") {
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      const info = statSync(candidate);
      if (info.isFile() && (info.mode & 0o111) !== 0) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

function canonical(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function createIfAbsent(path) {
  try {
    closeSync(openSync(path, "wx"));
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
}

function readPrompt(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") die(`prompt file not found: ${path}`);
    throw err;
  }
}

function readFromFd(fd) {
  const size = fstatSync(fd).size;
  if (size === 0) return "";
  const buf = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const n = readSync(fd, buf, offset, size - offset, offset);
    if (n === 0) break;
    offset += n;
  }
  return buf.subarray(0, offset).toString("utf8");
}

function readPid(file) {
  try {
    const pid = Number(readFileSync(file, "utf8").trim());
    if (!Number.isInteger(pid) || pid <= 1) return null;
    return pid;
  } catch {
    return null;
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

function cmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`).toString();
  } catch {
    return null;
  }
}

function ours(pid) {
  if (!alive(pid)) return false;
  const text = cmdline(pid);
  if (text === null) return true;
  if (text.length === 0) return false;
  return text.includes("agent-run");
}

function runRoot() {
  if (process.env.AGENT_RUN_ROOT) return resolve(process.env.AGENT_RUN_ROOT);
  return join(homedir(), "code", "tracefleet-wt");
}

function gitResult(repo, args) {
  return spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
}

function git(repo, args) {
  const result = gitResult(repo, args);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || `git ${args.join(" ")} failed`).trim();
    die(detail || `git ${args.join(" ")} failed`, 1);
  }
  return (result.stdout || "").replace(/\n$/, "");
}

function findRepo() {
  const cwd = gitResult(process.cwd(), ["rev-parse", "--show-toplevel"]);
  if (cwd.status === 0) return cwd.stdout.trim();
  let dir = dirname(SCRIPT_PATH);
  for (let i = 0; i < 6; i += 1) {
    const probe = gitResult(dir, ["rev-parse", "--show-toplevel"]);
    if (probe.status === 0) return probe.stdout.trim();
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  die("repo root can't be found");
}

function primaryCheckout(repo) {
  const listed = gitResult(repo, ["worktree", "list", "--porcelain"]);
  if (listed.status === 0) {
    const line = listed.stdout.split("\n").find((item) => item.startsWith("worktree "));
    if (line) return resolve(line.slice("worktree ".length));
  }
  const top = gitResult(repo, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) die("repo root can't be found", 1);
  return resolve(top.stdout.trim());
}

function parseSlug(value) {
  if (!SLUG_RE.test(value || "")) die(`invalid slug: ${value || ""}`);
  return value;
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(".", "");
}

function splitRunName(name) {
  const match = /^(.*)-(\d{8}T\d{6,}Z)$/.exec(name);
  if (!match || !SLUG_RE.test(match[1])) return null;
  return { slug: match[1], stamp: match[2], name };
}

function evidenceRuns(root, slug = "") {
  const dir = join(root, "evidence");
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => {
      const parsed = splitRunName(name);
      if (!parsed) return null;
      if (slug && parsed.slug !== slug) return null;
      return { ...parsed, dir: join(dir, name) };
    })
    .filter(Boolean)
    .sort((left, right) => left.name.localeCompare(right.name));
}

function activeRuns(root) {
  const runs = [];
  for (const run of evidenceRuns(root)) {
    const pid = readPid(join(run.dir, "pid"));
    if (pid && ours(pid)) runs.push({ ...run, pid });
  }
  return runs;
}

function isGitConfigEnv(name) {
  return name === "GIT_CONFIG_COUNT" || name.startsWith("GIT_CONFIG_KEY_") || name.startsWith("GIT_CONFIG_VALUE_");
}

function sanitizedEnv() {
  const env = {};
  const stripped = [];
  const gitConfig = [];
  for (const [name, value] of Object.entries(process.env)) {
    if (typeof value !== "string") continue;
    if (isGitConfigEnv(name)) {
      gitConfig.push(name);
      continue;
    }
    if (SECRET_RE.test(name)) {
      stripped.push(name);
      continue;
    }
    env[name] = value;
  }
  if (gitConfig.some((name) => SECRET_RE.test(name))) stripped.push(...gitConfig);
  else {
    for (const name of gitConfig) env[name] = process.env[name];
  }
  stripped.sort();
  return { env, stripped };
}

function assertArgvSafe(argv) {
  const skip = new Set();
  if (argv[0] === "codex") skip.add(argv.length - 1);
  if (argv[0] === "claude" || argv[0] === "gemini") {
    const promptAt = argv.indexOf("-p");
    if (promptAt >= 0) skip.add(promptAt + 1);
  }
  for (let index = 0; index < argv.length; index += 1) {
    if (skip.has(index)) continue;
    const arg = argv[index];
    for (const flag of FORBIDDEN) {
      if (arg.includes(flag)) die(`refusing forbidden flag ${flag}`);
    }
  }
}

function buildArgv(cli, prompt, worktree, evidence) {
  if (cli === "claude") {
    return [
      "claude",
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      "--permission-prompts",
      "none",
      "--allowedTools",
      ALLOW.join(","),
      "--disallowedTools",
      DENY.join(","),
    ];
  }
  if (cli === "codex") {
    return [
      "codex",
      "exec",
      "--sandbox",
      "workspace-write",
      "-c",
      'approval_policy="never"',
      "-c",
      "sandbox_workspace_write.network_access=false",
      "-C",
      worktree,
      "-o",
      join(evidence, "last-message.md"),
      prompt,
    ];
  }
  return [
    "gemini",
    "-p",
    prompt,
    "--sandbox",
    "--approval-mode",
    "plan",
  ];
}

function geminiAllowed() {
  return process.env.AGENT_RUN_ENABLE_GEMINI === "1" && executableOnPath("gemini");
}

function cliVersion(cli, env) {
  const result = spawnSync(cli, ["--version"], { encoding: "utf8", env });
  if (result.status !== 0) die(`${cli} --version failed`, 1);
  const line = `${result.stdout || ""}\n${result.stderr || ""}`
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) die(`${cli} --version failed`, 1);
  const prefix = `${cli} `;
  return line.startsWith(prefix) ? line.slice(prefix.length) : line;
}

function writeBlocker(dir, name, logPath) {
  const body = [
    "#!" + "/bin/sh",
    "set -eu",
    `printf '%s\\n' "blocked: ${name} $*" >> ${shQuote(logPath)}`,
    "exit 1",
    "",
  ].join("\n");
  const path = join(dir, name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function gitGuard(realGit, logPath) {
  return [
    "#!" + "/bin/sh",
    "set -eu",
    `real=${shQuote(realGit)}`,
    `log=${shQuote(logPath)}`,
    "printf '%s\\n' \"git $*\" >> \"$log\"",
    "blocked=",
    "cmd=",
    "sub=",
    "skip=0",
    "prev=",
    "phase=opts",
    "for arg in \"$@\"; do",
    "  if [ \"$skip\" -eq 1 ]; then",
    "    if [ \"$prev\" = \"-c\" ]; then",
    "      case \"$arg\" in",
    "        remote.*) blocked=config ;;",
    "      esac",
    "    fi",
    "    skip=0",
    "    prev=",
    "    continue",
    "  fi",
    "  if [ \"$phase\" = opts ]; then",
    "    case \"$arg\" in",
    "      --)",
    "        phase=cmd",
    "        continue",
    "        ;;",
    "      -C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--exec-path|--config-env)",
    "        prev=$arg",
    "        skip=1",
    "        continue",
    "        ;;",
    "      -c*)",
    "        value=${arg#-c}",
    "        value=${value#=}",
    "        case \"$value\" in",
    "          remote.*) blocked=config ;;",
    "        esac",
    "        continue",
    "        ;;",
    "      -*)",
    "        continue",
    "        ;;",
    "      *)",
    "        phase=cmd",
    "        ;;",
    "    esac",
    "  fi",
    "  if [ \"$phase\" = cmd ]; then",
    "    cmd=$arg",
    "    phase=rest",
    "    continue",
    "  fi",
    "  case \"$cmd\" in",
    "    remote)",
    "      case \"$arg\" in",
    "        -*) ;;",
    "        *)",
    "          if [ -z \"$sub\" ]; then",
    "            sub=$arg",
    "          fi",
    "          ;;",
    "      esac",
    "      ;;",
    "    config)",
    "      case \"$arg\" in",
    "        remote.*) blocked=config ;;",
    "      esac",
    "      ;;",
    "  esac",
    "done",
    "if [ \"$cmd\" = push ]; then",
    "  blocked=push",
    "fi",
    "if [ \"$cmd\" = remote ] && [ \"$sub\" = set-url ]; then",
    "  blocked=set-url",
    "fi",
    "if [ -n \"$blocked\" ]; then",
    "  printf '%s\\n' \"blocked: git $blocked\" >> \"$log\"",
    "  exit 1",
    "fi",
    "exec \"$real\" \"$@\"",
    "",
  ].join("\n");
}

function writeGuards(guardBin, realGit, logPath) {
  mkdirSync(guardBin, { recursive: true });
  for (const name of GUARD_NAMES) writeBlocker(guardBin, name, logPath);
  const gitPath = join(guardBin, "git");
  writeFileSync(gitPath, gitGuard(realGit, logPath));
  chmodSync(gitPath, 0o755);
}

function acquireLock(root) {
  const dir = join(root, "evidence");
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, ".lock");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lock, "wx");
      writeSync(fd, `${process.pid}\n`);
      closeSync(fd);
      return lock;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      const owner = readPid(lock);
      if (owner && ours(owner)) die(`a run is already active (pid ${owner})`);
      rmSync(lock, { force: true });
    }
  }
  die("a run is already active");
}

function refuseTarget(repo, worktree, branch) {
  if (canonical(worktree) === canonical(primaryCheckout(repo))) {
    die(`target is the primary checkout: ${worktree}`);
  }
  if (existsSync(worktree)) die(`path exists: ${worktree}`);
  const present = gitResult(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (present.status === 0) die(`branch exists: ${branch}`);
}

function printDryRun(plan) {
  process.stdout.write("dry-run\n");
  process.stdout.write(`worktree: ${plan.worktree}\n`);
  process.stdout.write(`branch: ${plan.branch}\n`);
  process.stdout.write(`evidence: ${plan.evidence}\n`);
  process.stdout.write(`argv: ${JSON.stringify(plan.argv)}\n`);
  process.stdout.write("guard: systemctl gh git curl wget sudo\n");
  process.stdout.write("guard-blocks: push, remote set-url, config remote.*\n");
}

function parseRun(rest) {
  const dry = rest.includes("--dry-run");
  const args = rest.filter((arg) => arg !== "--dry-run");
  if (args.length !== 3) usage();
  const [cli, slug, promptFile] = args;
  if (!CLIS.includes(cli)) die(`unknown cli: ${cli}`);
  return { cli, slug: parseSlug(slug), promptFile, dry };
}

function launch(meta, env) {
  const child = spawn(process.execPath, [SCRIPT_PATH, "__supervise", meta.evidence], {
    detached: true,
    stdio: "ignore",
    cwd: meta.cwd,
    env,
  });
  child.on("error", () => {});
  child.unref();
  if (!child.pid) die("failed to launch", 1);
  writeFileSync(join(meta.evidence, "pid"), `${child.pid}\n`);
  process.stdout.write(`evidence: ${meta.evidence}\n`);
  process.stdout.write(`worktree: ${meta.cwd}\n`);
  process.stdout.write(`branch: ${meta.branch}\n`);
  process.stdout.write(`pid: ${child.pid}\n`);
}

function run(rest) {
  const spec = parseRun(rest);
  if (spec.cli === "gemini" && !geminiAllowed()) die("gemini is not in rotation");
  const prompt = readPrompt(spec.promptFile);
  const repo = findRepo();
  const root = runRoot();
  const branch = `${spec.cli}/${spec.slug}`;
  const worktree = resolve(root, spec.slug);
  const evidence = join(root, "evidence", `${spec.slug}-${stamp()}`);
  const argv = buildArgv(spec.cli, prompt, worktree, evidence);
  assertArgvSafe(argv);
  if (spec.dry) {
    printDryRun({ worktree, branch, evidence, argv });
    return;
  }
  if (!executableOnPath(spec.cli)) die(`${spec.cli} not found on PATH`);
  const realGit = executableOnPath("git");
  if (!realGit) die("git not found on PATH", 1);
  refuseTarget(repo, worktree, branch);
  const { env, stripped } = sanitizedEnv();
  const version = cliVersion(spec.cli, env);
  const lock = acquireLock(root);
  try {
    const active = activeRuns(root);
    if (active.length) die(`a run is already active (pid ${active[0].pid})`);
    refuseTarget(repo, worktree, branch);
    mkdirSync(root, { recursive: true });
    git(repo, ["fetch", "origin"]);
    git(repo, ["worktree", "add", "-b", branch, worktree, "origin/main"]);
    const head = git(worktree, ["rev-parse", "HEAD"]);
    const base = git(repo, ["rev-parse", "origin/main"]);
    mkdirSync(evidence, { recursive: true });
    const guardBin = join(evidence, "guard-bin");
    const logPath = join(evidence, "guard.log");
    writeFileSync(logPath, "");
    writeGuards(guardBin, realGit, logPath);
    env.PATH = `${guardBin}:${env.PATH || ""}`;
    writeFileSync(join(evidence, "prompt.md"), prompt);
    writeFileSync(join(evidence, "command.txt"), `${JSON.stringify(argv)}\n`);
    writeFileSync(join(evidence, "versions.txt"), [
      `cli=${spec.cli}`,
      `version=${version}`,
      `head=${head}`,
      `base=${base}`,
      "",
    ].join("\n"));
    writeFileSync(join(evidence, "stripped-env.txt"), stripped.length ? `${stripped.join("\n")}\n` : "");
    writeFileSync(join(evidence, "run.json"), `${JSON.stringify({
      cli: spec.cli,
      argv,
      cwd: worktree,
      branch,
      evidence,
    })}\n`);
    if (stripped.length) {
      process.stderr.write(`agent-run: stripped ${stripped.join(" ")}\n`);
    }
    launch({ evidence, cwd: worktree, branch }, env);
  } finally {
    rmSync(lock, { force: true });
  }
}

function readExit(file) {
  try {
    const text = readFileSync(file, "utf8").trim();
    if (!/^-?\d+$/.test(text)) return null;
    return text;
  } catch {
    return null;
  }
}

function status(rest) {
  if (rest.length > 1) usage();
  const slug = rest.length === 1 ? parseSlug(rest[0]) : "";
  const runs = evidenceRuns(runRoot(), slug);
  if (!runs.length) {
    process.stdout.write("no runs\n");
    return;
  }
  for (const runDir of runs) {
    const pid = readPid(join(runDir.dir, "pid"));
    const code = readExit(join(runDir.dir, "exit-code"));
    if (pid && ours(pid)) {
      process.stdout.write(`${runDir.name} running pid=${pid}\n`);
    } else if (code !== null) {
      process.stdout.write(`${runDir.name} finished exit=${code}\n`);
    } else {
      process.stdout.write(`${runDir.name} stopped\n`);
    }
  }
}

function readVersions(file) {
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    out[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return out;
}

function gitOut(repo, args) {
  const result = gitResult(repo, args);
  const diffWithChanges = args[0] === "diff" && result.status === 1;
  if (result.status !== 0 && !diffWithChanges) {
    const detail = (result.stderr || result.stdout || `git ${args.join(" ")} failed`).trim();
    die(detail || `git ${args.join(" ")} failed`, 1);
  }
  return result.stdout || "";
}

function collect(rest) {
  if (rest.length !== 1) usage();
  const slug = parseSlug(rest[0]);
  const root = runRoot();
  const runs = evidenceRuns(root, slug);
  if (!runs.length) die(`no run for ${slug}`);
  const latest = runs[runs.length - 1];
  const pid = readPid(join(latest.dir, "pid"));
  if (pid && ours(pid)) die(`run still active: ${latest.dir}`);
  const versions = readVersions(join(latest.dir, "versions.txt"));
  if (!CLIS.includes(versions.cli || "")) die("versions.txt has no cli", 1);
  if (!versions.version) die("versions.txt has no version", 1);
  if (!SHA_RE.test(versions.base || "")) die("versions.txt has no base sha", 1);
  const worktree = resolve(root, slug);
  if (!existsSync(worktree)) die(`worktree missing: ${worktree}`, 1);
  const diff = [
    gitOut(worktree, ["diff", `${versions.base}..HEAD`]),
    gitOut(worktree, ["diff", "HEAD"]),
    gitOut(worktree, ["diff", "--cached"]),
  ].join("");
  writeFileSync(join(latest.dir, "diff.patch"), diff);
  writeFileSync(join(latest.dir, "status.txt"), gitOut(worktree, ["status", "--porcelain=v1", "-b"]));
  writeFileSync(
    join(latest.dir, "commits.txt"),
    gitOut(worktree, ["log", "--format=%H %s", `${versions.base}..HEAD`]),
  );
  createIfAbsent(join(latest.dir, "guard.log"));
  const body = [
    "## Summary",
    "",
    "(fill in)",
    "",
    "## Evidence",
    "",
    latest.dir,
    "",
    `Generated-by: ${versions.cli} ${versions.version}`,
    "",
  ].join("\n");
  writeFileSync(join(latest.dir, "pr-body.md"), body);
  process.stdout.write(`${join(latest.dir, "pr-body.md")}\n`);
}

function signal(pid, name) {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) return false;
  try {
    process.kill(-pid, name);
    return true;
  } catch {
    try {
      process.kill(pid, name);
      return true;
    } catch {
      return false;
    }
  }
}

async function stopAll(rest) {
  if (rest.length !== 0) usage();
  const runs = activeRuns(runRoot());
  if (!runs.length) {
    process.stdout.write("no live runs\n");
    return;
  }
  for (const runDir of runs) {
    signal(runDir.pid, "SIGTERM");
    process.stdout.write(`${runDir.pid} SIGTERM ${runDir.name}\n`);
  }
  await delay(STOP_GRACE_MS);
  for (const runDir of runs) {
    if (alive(runDir.pid)) {
      signal(runDir.pid, "SIGKILL");
      process.stdout.write(`${runDir.pid} SIGKILL ${runDir.name}\n`);
    } else {
      process.stdout.write(`${runDir.pid} exited ${runDir.name}\n`);
    }
  }
}

function extractClaudeResult(log) {
  let result = "";
  for (const line of log.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const event = JSON.parse(trimmed);
      if (event && event.type === "result" && typeof event.result === "string") {
        result = event.result;
      }
    } catch {
      continue;
    }
  }
  return result;
}

function withNewline(text) {
  if (!text) return "";
  return text.endsWith("\n") ? text : `${text}\n`;
}

async function supervise(rest) {
  if (rest.length !== 1) die("supervise needs an evidence dir", 1);
  const evidence = resolve(rest[0]);
  const meta = JSON.parse(readFileSync(join(evidence, "run.json"), "utf8"));
  if (!CLIS.includes(meta.cli) || !Array.isArray(meta.argv) || meta.argv[0] !== meta.cli) {
    die("refusing run.json", 1);
  }
  assertArgvSafe(meta.argv);
  const logFd = openSync(join(evidence, "run.log"), "a+");
  let child = null;
  const stopChild = (name) => {
    if (!child?.pid) return;
    try {
      process.kill(child.pid, name);
    } catch {
      return;
    }
  };
  process.on("SIGTERM", () => stopChild("SIGTERM"));
  process.on("SIGINT", () => stopChild("SIGTERM"));
  child = spawn(meta.argv[0], meta.argv.slice(1), {
    cwd: meta.cwd,
    env: process.env,
    stdio: ["ignore", logFd, logFd],
  });
  const code = await new Promise((resolveExit) => {
    child.on("error", () => resolveExit(127));
    child.on("exit", (exitCode) => resolveExit(exitCode === null ? 1 : exitCode));
  });
  const logText = readFromFd(logFd);
  closeSync(logFd);
  const lastPath = join(evidence, "last-message.md");
  if (meta.cli === "claude") {
    writeFileSync(lastPath, withNewline(extractClaudeResult(logText)));
  } else if (meta.cli === "gemini") {
    writeFileSync(lastPath, logText);
  } else {
    createIfAbsent(lastPath);
  }
  writeFileSync(join(evidence, "exit-code"), `${code}\n`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "__supervise") {
    await supervise(rest);
    return;
  }
  if (cmd === "run") {
    run(rest);
    return;
  }
  if (cmd === "status") {
    status(rest);
    return;
  }
  if (cmd === "collect") {
    collect(rest);
    return;
  }
  if (cmd === "stop-all") {
    await stopAll(rest);
    return;
  }
  usage();
}

main().catch((err) => {
  if (err instanceof AgentRunError) {
    process.stderr.write(`agent-run: ${err.message}\n`);
    process.exit(err.exitCode);
  }
  process.stderr.write(`agent-run: ${err.stack || err.message}\n`);
  process.exit(1);
});
