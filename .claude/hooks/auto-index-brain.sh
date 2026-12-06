#!/bin/bash
# auto-index-brain.sh — PostToolUse hook
# Regenerates brain/index.md when Write, Edit, or MultiEdit touches brain/.
# Emits bare wikilinks — no LLM-generated descriptions.

input=$(cat)

set -euo pipefail

: "${CLAUDE_PROJECT_DIR:?CLAUDE_PROJECT_DIR is required}"
BRAIN_DIR="${CLAUDE_PROJECT_DIR}/brain"
INDEX="${BRAIN_DIR}/index.md"

# Matchers select the tool. The path lives in the hook payload, not the matcher.
file_path=$(printf '%s' "$input" | node --input-type=module -e '
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
try {
  const value = JSON.parse(raw)?.tool_input?.file_path;
  if (typeof value === "string") process.stdout.write(value);
} catch {
  /* ignore payloads that are not hook JSON */
}
')

case "$file_path" in
  brain | brain/* | ./brain | ./brain/*) ;;
  "$BRAIN_DIR" | "$BRAIN_DIR"/*) ;;
  *) exit 0 ;;
esac

[ -d "$BRAIN_DIR" ] || exit 0
[ -f "$INDEX" ] || exit 0

# All .md files except index.md — relative paths without .md extension
disk=$(find "$BRAIN_DIR" -name "*.md" ! -name "index.md" -type f \
    | sed "s|^${BRAIN_DIR}/||; s|\.md$||" \
    | sort)

# Wikilinks in current index
indexed=$(sed -n 's/.*\[\[\([^]]*\)\]\].*/\1/p' "$INDEX" | sort)

# Exit fast if nothing changed (no new/removed files)
[ "$disk" = "$indexed" ] && exit 0

# --- Drift detected, rebuild ---

# Emit a list of bare wikilinks
emit_files() {
    while IFS= read -r f; do
        [ -z "$f" ] && continue
        echo "- [[$f]]"
    done
}

# Collect all top-level directories
dirs=$(echo "$disk" | grep '/' | sed 's|/.*||' | sort -u)

# Rebuild index
{
    echo "# Brain"
    for section in $dirs; do
        files=$(echo "$disk" | grep "^${section}\(/\|$\)" || true)
        [ -z "$files" ] && continue
        # Capitalize first letter for header
        header="$(echo "$section" | sed 's/./\U&/')"
        printf '\n## %s\n' "$header"
        echo "$files" | emit_files
    done

    # Top-level notes whose name is also a directory belong to that section.
    # Listing them again under Other makes the drift check fail forever.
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
