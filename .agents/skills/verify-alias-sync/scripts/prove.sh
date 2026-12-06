#!/usr/bin/env bash
# Drive alias-sync end to end and record evidence. Exit 0 only if every step passes.
set -u
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
CLI="$ROOT/apps/alias-sync/src/cli.js"
MASTER="$ROOT/apps/alias-sync/aliases.master"
EVID="${EVID:-/tmp/verify-alias-sync/$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$EVID"
fail=0
step() { # name expected_exit cmd...
  local name="$1" want="$2"; shift 2
  "$@" >"$EVID/$name.out" 2>"$EVID/$name.err"; local got=$?
  echo "$*" >"$EVID/$name.cmd"; echo "$got" >"$EVID/$name.exit"
  if [ "$got" = "$want" ] && check_"$name"; then echo "PASS $name" >>"$EVID/summary.txt"; else echo "FAIL $name (exit $got, want $want; or output check failed)" >>"$EVID/summary.txt"; fail=1; fi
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
check_doctor() { grep -q "^v" "$EVID/doctor.out"; }
check_hello() { [ "$(cat "$EVID/hello.out")" = "hello from alias-sync" ]; }
check_fixture() { node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(o.cx&&o.cy&&o.ll?0:1)' "$EVID/fixture.out"; }
check_live() {
  local names; names=$(sed -nE "s/^alias ([^=]+)=.*/\1/p" "$EVID/live-aliases.txt")
  [ -n "$names" ] || return 1
  for n in $names; do node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(process.argv[2] in o?0:1)' "$EVID/live.out" "$n" || return 1; done
}
check_diff() { [ "$(cat "$EVID/diff.exit")" = "0" ] && grep -q "^in sync" "$EVID/diff.out"; }
check_diff_live() { [ "$(cat "$EVID/diff_live.exit")" = "0" ] && grep -q "^in sync" "$EVID/diff_live.out"; }
check_error() { grep -q "^usage: alias-sync" "$EVID/error.err"; }
check_readonly() { cmp -s "$EVID/rcs.before" "$EVID/rcs.after"; }
check_break() { [ "$(cat "$EVID/break.exit")" = "1" ] && grep -qE "^(drift:|changed:)" "$EVID/break.out"; }
check_break_readonly() { cmp -s "$EVID/rcs.before" "$EVID/rcs.after-break"; }

: >"$EVID/summary.txt"
git -C "$ROOT" rev-parse HEAD >"$EVID/commit.txt"
hash_rcs "$EVID/rcs.before"
step doctor 0 node --version
step hello 0 node "$CLI" hello
step fixture 0 node "$CLI" list "$ROOT/apps/alias-sync/test/fixtures/sample.bashrc"
bash -ic 'alias' >"$EVID/live-aliases.txt" 2>/dev/null
step live 0 node "$CLI" list "$EVID/live-aliases.txt"
step diff 0 node "$CLI" diff --master "$MASTER" --live "$EVID/live-aliases.txt"
step diff_live 0 node "$CLI" diff --master "$MASTER"
step error 2 node "$CLI" nope
hash_rcs "$EVID/rcs.after"
if check_readonly; then echo "PASS readonly" >>"$EVID/summary.txt"; else echo "FAIL readonly (rc checksums changed)" >>"$EVID/summary.txt"; fail=1; fi
cp "$MASTER" "$EVID/aliases.master.break"
# Scratch copy only: add an alias that is not on the live shell so diff must report drift.
printf '\nalias __prove_break=%s\n' "not-on-live" >> "$EVID/aliases.master.break"
step break 1 node "$CLI" diff --master "$EVID/aliases.master.break" --live "$EVID/live-aliases.txt"
hash_rcs "$EVID/rcs.after-break"
if check_break_readonly; then echo "PASS break_readonly" >>"$EVID/summary.txt"; else echo "FAIL break_readonly (rc checksums changed)" >>"$EVID/summary.txt"; fail=1; fi
cat "$EVID/summary.txt"; echo "evidence: $EVID"
exit $fail
