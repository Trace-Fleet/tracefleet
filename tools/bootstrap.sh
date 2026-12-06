#!/usr/bin/env bash
# PREREQUISITES
# One-time manual setup. Read this before running.
# 1. `gh auth login` completed on this machine.
# 2. cx (Claude Code) signed in via browser.
# 3. cy (Codex) signed in via browser.
# 4. Sentry account created and the DSN put in SENTRY_DSN (the gitignored .env, see .env.example).
# 5. The tracefleet repo cloned to the expected path (~/code/tracefleet).

set -euo pipefail

POTETOS_PIN="0.1.0"
RULES_SEED="16fb18197d1eae365b9db861563379d9e7dbebe9"
INSTALL_SERVICE=0
START_SERVICE=0

usage() {
  cat <<'EOF'
Usage: tools/bootstrap.sh [--help] [--install-service] [--start]

Run from the repo root. Repeating the script leaves the tree unchanged.

Steps:
  mise      mise install, then mise trust if the config is not already trusted
  pnpm      pnpm install --frozen-lockfile
  aliases   require cx, cy, and grok in apps/alias-sync/aliases.master, then
            alias-sync diff in report-only mode (never writes rc files)
  potetos   refresh potetos-for-everyone at v0.1.0; no-op when that copy is current
  brain     seed the three standing rules only when a file is missing or different
  noodle    .noodle.toml with provider claude; scheduling stays on fleet-check
            and pr-sampler (backlog scheduling stays disabled)

--install-service  copy ops/systemd/noodle-tracefleet.service into
                   ~/.config/systemd/user and daemon-reload when the unit changes
--start            enable and start the user unit. Does not copy the unit unless
                   --install-service is also passed, and does not start it otherwise.
EOF
}

run() {
  local name=$1
  shift
  local rc=0
  "$@" || rc=$?
  case "$rc" in
    0) printf 'PASS %s\n' "$name" ;;
    10) printf 'SKIP %s\n' "$name" ;;
    *) printf 'FAIL %s\n' "$name"; exit 1 ;;
  esac
}

step_mise() {
  local log
  log=$(mktemp)
  if ! mise install >"$log" 2>&1; then
    cat "$log" >&2
    rm -f "$log"
    return 1
  fi
  rm -f "$log"
  if ! mise trust --show | grep -q ': trusted$'; then
    mise trust --yes
  fi
}

step_pnpm() {
  local log
  log=$(mktemp)
  if ! mise exec -- pnpm install --frozen-lockfile >"$log" 2>&1; then
    cat "$log" >&2
    rm -f "$log"
    return 1
  fi
  rm -f "$log"
}

step_aliases() {
  local master="apps/alias-sync/aliases.master" name missing=0
  for name in cx cy grok; do
    if ! grep -q "^alias ${name}=" "$master"; then
      printf 'alias %s is not defined in %s\n' "$name" "$master" >&2
      missing=1
    fi
  done
  if [[ "$missing" -ne 0 ]]; then
    return 1
  fi
  local out rc=0
  out=$(mise exec -- node apps/alias-sync/src/cli.js diff) || rc=$?
  if [[ "$rc" -ne 0 ]]; then
    printf '%s\n' "$out" >&2
    return 1
  fi
  return 0
}

step_potetos() {
  local manifest=".potetos/install.json" log rc=0
  if [[ -f "$manifest" ]]; then
    local version
    version=$(mise exec -- node -e 'const fs=require("node:fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(m.package_version||"");' "$manifest")
    if [[ "$version" == "$POTETOS_PIN" ]]; then
      if mise exec -- npx --yes "potetos-for-everyone@${POTETOS_PIN}" status >/dev/null 2>&1; then
        return 10
      fi
      # Pinned install is present. update without --force refuses edited skills.
      return 10
    fi
  fi
  log=$(mktemp)
  mise exec -- npx --yes "potetos-for-everyone@${POTETOS_PIN}" install >"$log" 2>&1 || rc=$?
  if [[ "$rc" -eq 0 ]]; then
    rm -f "$log"
    return 0
  fi
  if [[ -f .agents/skills/poteto-mode/SKILL.md ]] && grep -q 'already exist' "$log"; then
    rm -f "$log"
    return 10
  fi
  cat "$log" >&2
  rm -f "$log"
  return 1
}

rules_files() {
  printf '%s\n' \
    brain/standing-rules.md \
    brain/standing-rules/act-only-on-ryans-explicit-yes.md \
    brain/standing-rules/git-is-the-source-of-truth.md \
    brain/standing-rules/verification-first.md
}

ensure_rule_link() {
  local link=$1 index="brain/index.md" tmp
  if [[ -f "$index" ]] && grep -qF "[[${link}]]" "$index"; then
    return 1
  fi
  tmp=$(mktemp)
  if [[ ! -f "$index" ]]; then
    printf '# Brain\n\n## Standing-rules\n- [[%s]]\n' "$link" >"$tmp"
  else
    awk -v link="$link" '
      BEGIN { inserted = 0; in_section = 0 }
      /^## Standing-rules$/ { print; in_section = 1; next }
      in_section && /^## / && !inserted {
        print "- [[" link "]]"
        inserted = 1
        in_section = 0
      }
      { print }
      END {
        if (inserted) exit
        if (!in_section) {
          print ""
          print "## Standing-rules"
        }
        print "- [[" link "]]"
      }
    ' "$index" >"$tmp"
  fi
  mv "$tmp" "$index"
  return 0
}

step_brain() {
  local changed=0 rel expected
  while IFS= read -r rel; do
    expected=$(mktemp)
    git --no-pager show "${RULES_SEED}:${rel}" >"$expected"
    if [[ -f "$rel" ]] && cmp -s "$expected" "$rel"; then
      rm -f "$expected"
      continue
    fi
    mkdir -p "$(dirname "$rel")"
    mv "$expected" "$rel"
    changed=1
  done < <(rules_files)
  local link
  for link in \
    standing-rules \
    standing-rules/act-only-on-ryans-explicit-yes \
    standing-rules/git-is-the-source-of-truth \
    standing-rules/verification-first
  do
    if ensure_rule_link "$link"; then
      changed=1
    fi
  done
  if [[ "$changed" -eq 0 ]]; then
    return 10
  fi
  return 0
}

write_noodle_toml() {
  cat >.noodle.toml <<'EOF'
mode = "supervised"

[routing.defaults]
provider = "claude"
model = "claude-opus-4-6"

[skills]
paths = [".agents/skills"]

[adapters.backlog.scripts]
sync = "adapters/backlog-sync"
add = "adapters/backlog-add"
done = "adapters/backlog-done"
edit = "adapters/backlog-edit"
EOF
}

step_noodle() {
  local schedule=".agents/skills/schedule/SKILL.md"
  local unit="ops/systemd/noodle-tracefleet.service"
  if [[ ! -f "$schedule" || ! -f "$unit" ]]; then
    printf 'schedule skill or systemd unit is missing\n' >&2
    return 1
  fi
  if ! grep -q 'Backlog scheduling is disabled' "$schedule" \
    || ! grep -q 'fleet-check' "$schedule" \
    || ! grep -q 'pr-sampler' "$schedule" \
    || ! grep -q 'NOODLE_TODOS_FILE=/dev/null' "$unit"; then
    printf 'scheduling is not limited to fleet-check and pr-sampler\n' >&2
    return 1
  fi
  if [[ ! -f .noodle.toml ]]; then
    write_noodle_toml
    return 0
  fi
  if ! grep -q 'provider = "claude"' .noodle.toml; then
    printf '.noodle.toml exists but provider is not claude\n' >&2
    return 1
  fi
  return 10
}

step_service() {
  if [[ "$INSTALL_SERVICE" -ne 1 && "$START_SERVICE" -ne 1 ]]; then
    return 10
  fi
  local src="ops/systemd/noodle-tracefleet.service"
  local dest="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/noodle-tracefleet.service"
  local copied=0
  if [[ "$INSTALL_SERVICE" -eq 1 ]]; then
    if [[ -f "$dest" ]] && cmp -s "$src" "$dest"; then
      copied=0
    else
      mkdir -p "$(dirname "$dest")"
      cp "$src" "$dest"
      copied=1
      systemctl --user daemon-reload
    fi
  elif [[ ! -f "$dest" ]]; then
    printf 'pass --install-service to copy the unit before --start\n' >&2
    return 1
  fi
  if [[ "$START_SERVICE" -eq 1 ]]; then
    systemctl --user enable --now noodle-tracefleet.service
    return 0
  fi
  if [[ "$copied" -eq 1 ]]; then
    return 0
  fi
  return 10
}

main() {
  local root
  root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
  cd "$root"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --help|-h) usage; exit 0 ;;
      --install-service) INSTALL_SERVICE=1 ;;
      --start) START_SERVICE=1 ;;
      *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
    esac
    shift
  done
  run mise step_mise
  run pnpm step_pnpm
  run aliases step_aliases
  run potetos step_potetos
  run brain step_brain
  run noodle step_noodle
  if [[ "$INSTALL_SERVICE" -eq 1 || "$START_SERVICE" -eq 1 ]]; then
    run service step_service
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
