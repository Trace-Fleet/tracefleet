#!/usr/bin/env bash
# shellcheck disable=SC2317 # step and check_* run by name
set -u
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
CLI="$ROOT/apps/alias-sync/src/cli.js"
MASTER="$ROOT/apps/alias-sync/aliases.master"
EVID="${EVID:-/tmp/verify-alias-sync/$(date -u +%Y%m%dT%H%M%SZ)}"
fail=0

step() {
  local name="$1" want="$2"; shift 2
  "$@" >"$EVID/$name.out" 2>"$EVID/$name.err"; local got=$?
  echo "$*" >"$EVID/$name.cmd"; echo "$got" >"$EVID/$name.exit"
  local exit_ok=0
  if [ "$want" != "any" ] && [ "$got" != "$want" ]; then exit_ok=1; fi
  if [ "$exit_ok" = 0 ] && check_"$name"; then echo "PASS $name" >>"$EVID/summary.txt"; else echo "FAIL $name (exit $got, want $want; or output check failed)" >>"$EVID/summary.txt"; fail=1; fi
}

rc_paths() {
  printf '%s\n' \
    "$HOME/.bashrc" \
    "$HOME/.bash_profile" \
    "$HOME/.profile" \
    "$HOME/.bash_aliases" \
    "$HOME/.zshrc" \
    "$HOME/.zprofile" \
    "$HOME/.config/fish/config.fish"
}

hash_rcs() {
  local out="$1" p
  : >"$out"
  while IFS= read -r p; do
    [ -f "$p" ] || continue
    sha256sum "$p" >>"$out"
  done < <(rc_paths)
}

run_doctor() {
  local node_pin pnpm_pin node_ver pnpm_ver mise_out
  node_pin=$(awk -F'"' '/^node = /{print $2; exit}' "$ROOT/mise.toml")
  pnpm_pin=$(awk -F'"' '/^pnpm = /{print $2; exit}' "$ROOT/mise.toml")
  [ -n "$node_pin" ] && [ -n "$pnpm_pin" ] || return 1
  node_ver=$(node --version) || return 1
  pnpm_ver=$(pnpm --version) || return 1
  mise_out=$(mise ls --current) || return 1
  printf 'node_pin %s\n' "$node_pin"
  printf 'pnpm_pin %s\n' "$pnpm_pin"
  printf 'node_version %s\n' "$node_ver"
  printf 'pnpm_version %s\n' "$pnpm_ver"
  printf '%s\n' "$mise_out"
  git -C "$ROOT" status -sb || return 1
  [ "$node_ver" = "v${node_pin}" ] || return 1
  [ "$pnpm_ver" = "$pnpm_pin" ] || return 1
  printf '%s\n' "$mise_out" | awk -v tool=node -v ver="$node_pin" '$1==tool && $2==ver {ok=1} END{exit !ok}' || return 1
  printf '%s\n' "$mise_out" | awk -v tool=pnpm -v ver="$pnpm_pin" '$1==tool && $2==ver {ok=1} END{exit !ok}'
}

check_doctor() {
  local out="$EVID/doctor.out" node_pin pnpm_pin
  node_pin=$(awk -F'"' '/^node = /{print $2; exit}' "$ROOT/mise.toml")
  pnpm_pin=$(awk -F'"' '/^pnpm = /{print $2; exit}' "$ROOT/mise.toml")
  [ -n "$node_pin" ] && [ -n "$pnpm_pin" ] || return 1
  grep -qxF "node_version v${node_pin}" "$out" || return 1
  grep -qxF "pnpm_version ${pnpm_pin}" "$out" || return 1
  awk -v tool=node -v ver="$node_pin" '$1==tool && $2==ver {ok=1} END{exit !ok}' "$out" || return 1
  awk -v tool=pnpm -v ver="$pnpm_pin" '$1==tool && $2==ver {ok=1} END{exit !ok}' "$out" || return 1
  grep -q '^## ' "$out"
}

check_hello() { [ "$(cat "$EVID/hello.out")" = "hello from alias-sync" ]; }
check_fixture() { node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(o.cx&&o.cy&&o.ll?0:1)' "$EVID/fixture.out"; }

check_live() {
  local names n
  names=$(sed -nE 's/^alias ([^=]+)=.*/\1/p' "$EVID/live-aliases.txt")
  if [ -z "$names" ]; then
    [ "$(cat "$EVID/live.out")" = "{}" ]
    return
  fi
  for n in $names; do
    node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(process.argv[2] in o?0:1)' "$EVID/live.out" "$n" || return 1
  done
}

check_sync() { grep -q '^in sync' "$EVID/sync.out"; }

check_break() {
  local seed got
  seed=$(tr -d '\n' < "$EVID/break.seed")
  got=$(tr -d '\n' < "$EVID/break.exit")
  [ "$got" = "1" ] || return 1
  [ -n "$seed" ] || return 1
  awk -v seed="$seed" '
    NR == 1 {
      if ($0 !~ /^drift: 0 missing, 0 extra, [0-9]+ changed$/) exit 1
      next
    }
    $0 == "changed:" { section = "changed"; next }
    $0 ~ /^missing \(/ { section = "missing"; next }
    $0 ~ /^extra \(/ { section = "extra"; next }
    $0 ~ /^  [^[:space:]]/ {
      if (section == "changed" && substr($0, 3) == seed) found = 1
      next
    }
    END { if (!found) exit 1 }
  ' "$EVID/break.out"
}

check_live_io() {
  [ ! -s "$EVID/live_io.out" ] || return 1
  grep -q 'cannot read live file' "$EVID/live_io.err"
}

check_error() { grep -q '^usage: alias-sync' "$EVID/error.err"; }

check_report() {
  local name=$1 got
  got=$(tr -d '\n' < "$EVID/$name.exit")
  if [ "$got" = "0" ]; then
    grep -q '^in sync' "$EVID/$name.out"
    return
  fi
  if [ "$got" = "1" ]; then
    grep -q '^drift:' "$EVID/$name.out"
    return
  fi
  return 1
}

check_live_diff() { check_report live_diff; }
check_user_diff() { check_report user_diff; }
check_readonly() { cmp -s "$EVID/rcs.before" "$EVID/rcs.after"; }

if [ "${1:-}" = "--check" ]; then
  [ "${2:-}" = "break" ] || exit 2
  [ -d "${EVID}" ] || exit 2
  if check_break; then exit 0; fi
  printf 'break check: report does not name %s\n' "$(tr -d '\n' < "$EVID/break.seed")" >&2
  exit 1
fi

mkdir -p "$EVID"
: >"$EVID/summary.txt"
git -C "$ROOT" rev-parse HEAD >"$EVID/commit.txt"
hash_rcs "$EVID/rcs.before"

step doctor 0 run_doctor
step hello 0 node "$CLI" hello
step fixture 0 node "$CLI" list "$ROOT/apps/alias-sync/test/fixtures/sample.bashrc"

printf '%s\n' "alias cx='claude'" "alias __prove_break='same'" >"$EVID/sync.live"
cp "$EVID/sync.live" "$EVID/sync.master"
printf '%s\n' "alias cx='claude'" "alias __prove_break='changed'" >"$EVID/break.master"
printf '%s\n' __prove_break >"$EVID/break.seed"
step sync 0 node "$CLI" diff --master "$EVID/sync.master" --live "$EVID/sync.live"
step break 1 node "$CLI" diff --master "$EVID/break.master" --live "$EVID/sync.live"
step live_io 2 node "$CLI" diff --master "$EVID/sync.master" --live "$EVID/missing-live"

step error 2 node "$CLI" nope

bash -ic 'alias' >"$EVID/live-aliases.txt" 2>"$EVID/live-capture.err"
echo $? >"$EVID/live-capture.exit"
echo "bash -ic alias" >"$EVID/live-capture.cmd"
if [ "$(tr -d '\n' < "$EVID/live-capture.exit")" = "0" ]; then
  echo "PASS live_capture" >>"$EVID/summary.txt"
else
  echo "FAIL live_capture (exit $(tr -d '\n' < "$EVID/live-capture.exit"))" >>"$EVID/summary.txt"
  fail=1
fi
step live 0 node "$CLI" list "$EVID/live-aliases.txt"
step live_diff any node "$CLI" diff --master "$MASTER" --live "$EVID/live-aliases.txt"
step user_diff any node "$CLI" diff --master "$MASTER"

hash_rcs "$EVID/rcs.after"
if check_readonly; then echo "PASS readonly" >>"$EVID/summary.txt"; else echo "FAIL readonly (rc checksums changed)" >>"$EVID/summary.txt"; fail=1; fi
cat "$EVID/summary.txt"; echo "evidence: $EVID"
exit $fail
