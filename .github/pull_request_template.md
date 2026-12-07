## Summary

## Verification

Commands run, and what they printed. A `fix` commit needs a regression test in this pull request, or the `no-regression-test` label when the change cannot have one.

## Gate

Leave this pull request in draft until, on this exact head:

- CI checks are green
- unresolved Bugbot threads are empty
- open code-scanning alerts are empty

Do not mark it ready, and do not merge it, before that.

Do not include secrets, DSNs, tokens, or identity attributes.
