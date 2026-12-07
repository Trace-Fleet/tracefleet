#!/usr/bin/env bash
set -u
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
# shellcheck disable=SC1091 # sourced for its functions
source "$ROOT/tools/bootstrap.sh"
cd "$ROOT"
fail=0
pass() { echo "PASS $1"; }
bad() { echo "FAIL $1" >&2; fail=1; }

xdg=$(mktemp -d)
calls=$(mktemp)
export XDG_CONFIG_HOME="$xdg"
INSTALL_SERVICE=1
START_SERVICE=0
SYSTEMCTL_RC=1
systemctl() {
  printf '%s\n' "$*" >> "$calls"
  return "$SYSTEMCTL_RC"
}
rc=0
step_service || rc=$?
if [[ "$rc" -eq 1 ]] && grep -q daemon-reload "$calls"; then
  pass reload-fails
else
  bad reload-fails
fi
: > "$calls"
SYSTEMCTL_RC=0
rc=0
step_service || rc=$?
if [[ "$rc" -eq 0 ]] && grep -q daemon-reload "$calls"; then
  pass reload-again
else
  bad reload-again
fi
rm -rf "$xdg"
rm -f "$calls"
unset -f systemctl
INSTALL_SERVICE=0

seed_tree() {
  local dir=$1
  mkdir -p "$dir/brain/standing-rules"
  printf 'KEEP\n' > "$dir/brain/standing-rules.md"
  printf 'KEEP\n' > "$dir/brain/standing-rules/act-only-on-ryans-explicit-yes.md"
  printf 'KEEP\n' > "$dir/brain/standing-rules/git-is-the-source-of-truth.md"
  printf 'KEEP\n' > "$dir/brain/standing-rules/verification-first.md"
}
kept() {
  local dir=$1 f
  for f in \
    brain/standing-rules.md \
    brain/standing-rules/act-only-on-ryans-explicit-yes.md \
    brain/standing-rules/git-is-the-source-of-truth.md \
    brain/standing-rules/verification-first.md
  do
    [[ "$(cat "$dir/$f")" == "KEEP" ]] || return 1
  done
}

tree=$(mktemp -d)
seed_tree "$tree"
rc=0
(
  cd "$tree"
  git() { return 1; }
  step_brain
) || rc=$?
if [[ "$rc" -eq 1 ]] && kept "$tree"; then
  pass show-fails
else
  bad show-fails
fi
rm -rf "$tree"

tree=$(mktemp -d)
seed_tree "$tree"
rc=0
(
  cd "$tree"
  git() { return 0; }
  step_brain
) || rc=$?
if [[ "$rc" -eq 1 ]] && kept "$tree"; then
  pass show-empty
else
  bad show-empty
fi
rm -rf "$tree"

rc=0
(
  cd "$ROOT"
  mise() { return 0; }
  step_aliases
) || rc=$?
if [[ "$rc" -eq 0 ]] && ! usage | grep -q grok; then
  pass aliases-cx-cy
else
  bad aliases-cx-cy
fi

exit "$fail"
