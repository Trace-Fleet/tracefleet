#!/usr/bin/env bash
set -euo pipefail

root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
script=$root/ops/bin/xdg-open
unit=$root/ops/systemd/noodle-tracefleet.service
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/bin"
cat >"$tmp/bin/xdg-open" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$TRACEFLEET_BROWSER_LOG"
EOF
chmod +x "$tmp/bin/xdg-open"

export TRACEFLEET_BROWSER_LOG=$tmp/log
export TRACEFLEET_BROWSER_STATE_DIR=$tmp/state
export PATH="$tmp/bin:$PATH"
: >"$TRACEFLEET_BROWSER_LOG"

lines() {
  wc -l <"$TRACEFLEET_BROWSER_LOG" | tr -d '[:space:]'
}

err=$tmp/err
run() {
  timeout 5 "$script" "$@" 2>"$err"
}

help=$(run --help)
section=$(
  awk '
    $0 == "## Browser policy for noodle" { p = 1 }
    p && /^## / && seen { exit }
    p { print; seen = 1 }
  ' "$root/HANDOFF.md"
)
if [[ "$help" != "$section" ]]; then
  printf 'FAIL help differs from HANDOFF\n' >&2
  diff -u <(printf '%s\n' "$section") <(printf '%s\n' "$help") >&2 || true
  exit 1
fi
[[ "$(lines)" == 0 ]]

run http://localhost:3000
[[ ! -s "$err" ]]
[[ "$(lines)" == 1 ]]
[[ "$(cat "$TRACEFLEET_BROWSER_LOG")" == "http://localhost:3000" ]]
grep -qx 'http://localhost:3000' "$tmp/state/http:%2F%2Flocalhost:3000"

run http://localhost:3000/other
[[ "$(lines)" == 1 ]]
grep -qx 'origin already open in a tab, not opening another' "$err"

run 'http://localhost:3000?x=1'
[[ "$(lines)" == 1 ]]
grep -qx 'origin already open in a tab, not opening another' "$err"

run https://github.com/x
[[ ! -s "$err" ]]
[[ "$(lines)" == 2 ]]
grep -qx 'https://github.com/x' <(tail -n 1 "$TRACEFLEET_BROWSER_LOG")
grep -qx 'https://github.com:443' "$tmp/state/https:%2F%2Fgithub.com:443"

run mailto:a@b.c
run mailto:a@b.c
[[ "$(lines)" == 4 ]]
logged=$(tail -n 2 "$TRACEFLEET_BROWSER_LOG")
[[ "$logged" == $'mailto:a@b.c\nmailto:a@b.c' ]]

export TRACEFLEET_BROWSER_STATE_DIR=$tmp/norm
: >"$TRACEFLEET_BROWSER_LOG"
run http://localhost/a
run http://localhost:80/b
run 'HTTP://LocalHost/c'
run 'http://user:secret@localhost/d'
[[ "$(lines)" == 1 ]]
[[ "$(cat "$TRACEFLEET_BROWSER_LOG")" == "http://localhost/a" ]]

export TRACEFLEET_BROWSER_STATE_DIR=$tmp/github
: >"$TRACEFLEET_BROWSER_LOG"
run 'https://GitHub.com/y'
run 'https://github.com/z'
[[ "$(lines)" == 1 ]]
grep -qx 'origin already open in a tab, not opening another' "$err"

mkdir -p "$tmp/failbin"
cat >"$tmp/failbin/xdg-open" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$TRACEFLEET_BROWSER_LOG"
exit 1
EOF
chmod +x "$tmp/failbin/xdg-open"
export TRACEFLEET_BROWSER_STATE_DIR=$tmp/fail
export PATH="$tmp/failbin:${PATH#"$tmp/bin:"}"
: >"$TRACEFLEET_BROWSER_LOG"
set +e
run http://fail.example/a
fail_rc=$?
set -e
[[ "$fail_rc" -ne 0 ]]
[[ "$(lines)" == 1 ]]
run http://fail.example/b
[[ "$(lines)" == 1 ]]
grep -qx 'origin already open in a tab, not opening another' "$err"
grep -qx 'http://fail.example:80' "$tmp/fail/http:%2F%2Ffail.example:80"

grep -qx 'Environment=PATH=%h/code/tracefleet/ops/bin:%h/.local/bin:/usr/local/bin:/usr/bin' "$unit"
grep -qx 'ExecStart=/usr/bin/mise exec -C %h/code/tracefleet -- noodle start' "$unit"
if grep -q 'NOODLE_NO_BROWSER' "$unit"; then
  printf 'FAIL unit still sets NOODLE_NO_BROWSER\n' >&2
  exit 1
fi
if grep -E -q '^(Environment=)?(DISPLAY|WAYLAND_DISPLAY)=' "$unit"; then
  printf 'FAIL unit sets a display variable\n' >&2
  exit 1
fi

printf 'PASS xdg-open\n'
