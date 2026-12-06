#!/usr/bin/env bash
# Drive alias-sync end to end and record evidence. Exit 0 only if every step passes.
set -u
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
CLI="$ROOT/apps/alias-sync/src/cli.js"
EVID="${EVID:-/tmp/verify-alias-sync/$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$EVID"
fail=0
step() { # name expected_exit cmd...
  local name="$1" want="$2"; shift 2
  "$@" >"$EVID/$name.out" 2>"$EVID/$name.err"; local got=$?
  echo "$*" >"$EVID/$name.cmd"; echo "$got" >"$EVID/$name.exit"
  if [ "$got" = "$want" ] && check_"$name"; then echo "PASS $name" >>"$EVID/summary.txt"; else echo "FAIL $name (exit $got, want $want; or output check failed)" >>"$EVID/summary.txt"; fail=1; fi
}
check_doctor() { grep -q "^v" "$EVID/doctor.out"; }
check_hello() { [ "$(cat "$EVID/hello.out")" = "hello from alias-sync" ]; }
check_fixture() { node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(o.cx&&o.cy&&o.ll?0:1)' "$EVID/fixture.out"; }
check_live() {
  local names; names=$(sed -nE "s/^alias ([^=]+)=.*/\1/p" "$EVID/live-aliases.txt")
  [ -n "$names" ] || return 1
  for n in $names; do node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(process.argv[2] in o?0:1)' "$EVID/live.out" "$n" || return 1; done
}
check_error() { grep -q "^usage: alias-sync" "$EVID/error.err"; }

: >"$EVID/summary.txt"
git -C "$ROOT" rev-parse HEAD >"$EVID/commit.txt"
step doctor 0 node --version
step hello 0 node "$CLI" hello
step fixture 0 node "$CLI" list "$ROOT/apps/alias-sync/test/fixtures/sample.bashrc"
bash -ic 'alias' >"$EVID/live-aliases.txt" 2>/dev/null
step live 0 node "$CLI" list "$EVID/live-aliases.txt"
step error 2 node "$CLI" nope
cat "$EVID/summary.txt"; echo "evidence: $EVID"
exit $fail
