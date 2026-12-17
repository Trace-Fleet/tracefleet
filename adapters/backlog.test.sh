#!/bin/sh
set -eu
ROOT=$(CDPATH='' cd -- "$(dirname "$0")/.." && pwd)
ADD="$ROOT/adapters/backlog-add"
SYNC="$ROOT/adapters/backlog-sync"
fail=0

pass() { echo "PASS $1"; }
fail_step() { echo "FAIL $1" >&2; fail=1; }

section_of() {
  NOODLE_TODOS_FILE="$1" "$SYNC" | grep "\"id\":\"$2\"," | sed -n 's/.*"section":"\([^"]*\)".*/\1/p'
}

line_no() {
  grep -n "$2" "$1" | head -n1 | cut -d: -f1
}

f=$(mktemp)
cat > "$f" <<'EOF'
# Todos

<!-- next-id: 3 -->

## Inbox
1. [ ] first

## Later
2. [ ] second
EOF

printf '%s' '{"title":"new inbox","section":"Inbox"}' | NOODLE_TODOS_FILE="$f" "$ADD" >/dev/null
if [ "$(section_of "$f" 3)" = "Inbox" ]; then pass section; else fail_step section; fi
inbox_at=$(line_no "$f" '^3\. \[ \] new inbox$')
later_at=$(line_no "$f" '^## Later$')
if [ -n "$inbox_at" ] && [ -n "$later_at" ] && [ "$inbox_at" -lt "$later_at" ]; then
  pass placement
else
  fail_step placement
fi

printf '%s' '{"title":"parked","section":"Someday"}' | NOODLE_TODOS_FILE="$f" "$ADD" >/dev/null
if [ "$(section_of "$f" 4)" = "Someday" ] && [ "$(grep -c '^## Someday$' "$f")" -eq 1 ]; then
  pass create-heading
else
  fail_step create-heading
fi
if [ "$(section_of "$f" 1)" = "Inbox" ] && [ "$(section_of "$f" 2)" = "Later" ]; then
  pass neighbors
else
  fail_step neighbors
fi

printf '%s' '{"title":"say \"hi\" and a\\b","section":"Inbox"}' | NOODLE_TODOS_FILE="$f" "$ADD" >/dev/null
if grep -qF 'say "hi" and a\b' "$f" && [ "$(section_of "$f" 5)" = "Inbox" ]; then
  pass json-add
else
  fail_step json-add
fi

printf '%s' '{"title":"\u0041lpha"}' | NOODLE_TODOS_FILE="$f" "$ROOT/adapters/backlog-edit" 1
if grep -q '^1\. \[ \] Alpha$' "$f"; then pass json-edit; else fail_step json-edit; fi

if printf '%s' 'not-json' | NOODLE_TODOS_FILE="$f" "$ADD" >/dev/null 2>&1; then
  fail_step invalid-json
else
  pass invalid-json
fi

printf '%s' '{"title":"a & b / c \\ d \"q\""}' | NOODLE_TODOS_FILE="$f" "$ROOT/adapters/backlog-edit" 2
if grep -qF '2. [ ] a & b / c \ d "q"' "$f"; then pass literal; else fail_step literal; fi
if grep -q '^1\. \[ \] Alpha$' "$f" && grep -q '^## Later$' "$f"; then
  pass literal-neighbors
else
  fail_step literal-neighbors
fi

tags_of() {
  NOODLE_TODOS_FILE="$1" "$SYNC" | grep "\"id\":\"$2\"," | sed -n 's/.*"tags":\(\[[^]]*\]\).*/\1/p'
}

tf=$(mktemp)
cat > "$tf" <<'EOF'
# Todos

<!-- next-id: 4 -->

## Inbox
1. [ ] plain item
2. [ ] one tag #alpha
3. [ ] several #alpha #beta #gamma
EOF

if [ "$(tags_of "$tf" 1)" = "[]" ]; then pass tags-none; else fail_step tags-none; fi
if [ "$(tags_of "$tf" 2)" = '["alpha"]' ]; then pass tags-one; else fail_step tags-one; fi
if [ "$(tags_of "$tf" 3)" = '["alpha","beta","gamma"]' ]; then pass tags-several; else fail_step tags-several; fi
if [ "$("$SYNC" --format-tags 'alpha,,beta,')" = '["alpha","beta"]' ]; then
  pass tags-empty-entries
else
  fail_step tags-empty-entries
fi

rm -f "$f" "$tf"
exit "$fail"
