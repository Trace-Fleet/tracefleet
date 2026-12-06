#!/usr/bin/env bash
# Fail a pull request that has fix commits and no regression-test diff.
# Skip when the PR carries the no-regression-test label.
set -euo pipefail

if [[ -z "${BASE_SHA:-}" || -z "${HEAD_SHA:-}" ]]; then
  echo "BASE_SHA and HEAD_SHA are required" >&2
  exit 2
fi

has_skip_label() {
  local name raw
  if [[ -n "${PR_LABELS:-}" ]]; then
    IFS=',' read -ra names <<< "$PR_LABELS"
    for name in "${names[@]}"; do
      raw="${name#"${name%%[![:space:]]*}"}"
      raw="${raw%"${raw##*[![:space:]]}"}"
      if [[ "$raw" == "no-regression-test" ]]; then
        return 0
      fi
    done
  fi
  if [[ -n "${GITHUB_EVENT_PATH:-}" && -f "${GITHUB_EVENT_PATH}" ]]; then
    if jq -e '.pull_request.labels[]? | select(.name == "no-regression-test")' "$GITHUB_EVENT_PATH" >/dev/null; then
      return 0
    fi
  fi
  return 1
}

is_test_path() {
  case "$1" in
    test/* | */test/* | tests/* | */tests/* | __tests__/* | */__tests__/*) return 0 ;;
    *.test.* | *.spec.*) return 0 ;;
    .agents/skills/*/scripts/prove.sh) return 0 ;;
  esac
  return 1
}

if has_skip_label; then
  echo "SKIP regression-test check: label no-regression-test"
  exit 0
fi

fix_count=0
fix_re='^fix(\([^)]+\))?!?:'
while IFS= read -r subject; do
  [[ -n "$subject" ]] || continue
  if [[ "$subject" =~ $fix_re ]]; then
    fix_count=$((fix_count + 1))
  fi
done < <(git log --format=%s "${BASE_SHA}..${HEAD_SHA}")

if [[ "$fix_count" -eq 0 ]]; then
  echo "PASS regression-test check: no fix commits"
  exit 0
fi

test_files=()
while IFS= read -r path; do
  [[ -n "$path" ]] || continue
  if is_test_path "$path"; then
    test_files+=("$path")
  fi
done < <(git diff --name-only "${BASE_SHA}...${HEAD_SHA}")

if [[ "${#test_files[@]}" -gt 0 ]]; then
  echo "PASS regression-test check: ${fix_count} fix commit(s) and ${#test_files[@]} test file(s)"
  printf '  %s\n' "${test_files[@]}"
  exit 0
fi

echo "FAIL regression-test check: ${fix_count} fix commit(s) and no test changes" >&2
echo "Add a regression test under test/, tests/, __tests__/, *.test.*, *.spec.*, *.test.sh, or a verify skill prove.sh." >&2
echo "For a doc-only or untestable fix, add the label no-regression-test." >&2
exit 1
