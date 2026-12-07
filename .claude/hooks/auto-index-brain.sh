#!/bin/bash

input=$(cat)

set -euo pipefail

: "${CLAUDE_PROJECT_DIR:?CLAUDE_PROJECT_DIR is required}"
BRAIN_DIR="${CLAUDE_PROJECT_DIR}/brain"
INDEX="${BRAIN_DIR}/index.md"

file_path=$(printf '%s' "$input" | node --input-type=module -e '
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
try {
  const value = JSON.parse(raw)?.tool_input?.file_path;
  if (typeof value === "string") process.stdout.write(value);
} catch {}
')

case "$file_path" in
  brain | brain/* | ./brain | ./brain/*) ;;
  "$BRAIN_DIR" | "$BRAIN_DIR"/*) ;;
  *) exit 0 ;;
esac

[ -d "$BRAIN_DIR" ] || exit 0
[ -f "$INDEX" ] || exit 0

disk=$(find "$BRAIN_DIR" -name "*.md" ! -name "index.md" -type f \
    | sed "s|^${BRAIN_DIR}/||; s|\.md$||" \
    | sort)

indexed=$(sed -n 's/.*\[\[\([^]]*\)\]\].*/\1/p' "$INDEX" | sort)

[ "$disk" = "$indexed" ] && exit 0

emit_files() {
    while IFS= read -r f; do
        [ -z "$f" ] && continue
        echo "- [[$f]]"
    done
}

dirs=$(echo "$disk" | grep '/' | sed 's|/.*||' | sort -u)

{
    echo "# Brain"
    for section in $dirs; do
        files=$(echo "$disk" | grep "^${section}\(/\|$\)" || true)
        [ -z "$files" ] && continue
        header="${section^}"
        printf '\n## %s\n' "$header"
        echo "$files" | emit_files
    done

    standalone=$(echo "$disk" | grep -v '/' || true)
    if [ -n "$dirs" ] && [ -n "$standalone" ]; then
        standalone=$(printf '%s\n' "$standalone" | grep -vxF -f <(printf '%s\n' "$dirs") || true)
    fi
    if [ -n "$standalone" ]; then
        printf '\n## Other\n'
        echo "$standalone" | emit_files
    fi
    echo ""
} > "$INDEX"
