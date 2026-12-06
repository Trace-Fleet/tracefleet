#!/usr/bin/env bash
# PostToolUse indexing runs only when tool_input.file_path is under brain/.
set -eu
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
HOOK="$ROOT/.claude/hooks/auto-index-brain.sh"
fail=0

pass() { echo "PASS $1"; }
fail_step() { echo "FAIL $1" >&2; fail=1; }

setup() {
  if [ -n "${tmp:-}" ]; then rm -rf "$tmp"; fi
  tmp=$(mktemp -d)
  mkdir -p "$tmp/brain/principles" "$tmp/brain-evil"
  printf '# note\n' >"$tmp/brain/principles.md"
  printf '# child\n' >"$tmp/brain/principles/child.md"
  printf '# Brain\n\n# stale\n' >"$tmp/brain/index.md"
  printf '# not the vault\n' >"$tmp/brain-evil/index.md"
}

run_hook() {
  CLAUDE_PROJECT_DIR="$tmp" bash "$HOOK"
}

setup
before=$(cat "$tmp/brain/index.md")
printf '%s' '{"tool_input":{"file_path":"README.md"}}' | run_hook
if [ "$(cat "$tmp/brain/index.md")" = "$before" ]; then pass outside; else fail_step outside; fi

printf '%s' "{\"tool_input\":{\"file_path\":\"$tmp/brain-evil/index.md\"}}" | run_hook
if [ "$(cat "$tmp/brain/index.md")" = "$before" ]; then pass prefix; else fail_step prefix; fi

printf '%s' '' | run_hook
if [ "$(cat "$tmp/brain/index.md")" = "$before" ]; then pass empty; else fail_step empty; fi

printf '%s' '{"tool_input":{"file_path":"brain/principles.md"}}' | run_hook
if grep -q '\[\[principles\]\]' "$tmp/brain/index.md" && grep -q '\[\[principles/child\]\]' "$tmp/brain/index.md"; then
  pass relative
else
  fail_step relative
fi

principles_links=$(grep -c '\[\[principles\]\]' "$tmp/brain/index.md" || true)
if [ "$principles_links" -eq 1 ]; then pass once; else fail_step once; fi

touch -d '2000-01-01 00:00:00' "$tmp/brain/index.md"
before_index=$(cat "$tmp/brain/index.md")
printf '%s' '{"tool_input":{"file_path":"brain/principles.md"}}' | run_hook
after_mtime=$(stat -c %Y "$tmp/brain/index.md")
if [ "$after_mtime" = "$(date -d '2000-01-01 00:00:00' +%s)" ] && [ "$(cat "$tmp/brain/index.md")" = "$before_index" ]; then
  pass idempotent
else
  fail_step idempotent
fi

setup
printf '%s' "{\"tool_input\":{\"file_path\":\"$tmp/brain/principles/child.md\"}}" | run_hook
if grep -q '\[\[principles/child\]\]' "$tmp/brain/index.md"; then pass absolute; else fail_step absolute; fi

rm -rf "$tmp"
exit "$fail"
