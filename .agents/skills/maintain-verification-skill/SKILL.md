---
name: maintain-verification-skill
description: Repair a project verification skill whose feature map or commands drifted. Use when app behavior and verification docs no longer agree.
---
# Maintain Verification Skill

1. Diff the current product surfaces against the verification feature map.
2. Run one representative live pass before changing the skill so drift is observed, not guessed.
3. Classify differences as product regression, intentional product change, environment drift, or verifier bug.
4. Update only proven verifier drift. Do not rewrite expectations to make a product regression green.
5. Re-run affected features plus one untouched control feature.
6. A product regression gets a test that fails before the fix and passes after it. Do not drop that test to go green.
7. A fix is not done if it adds an explanatory or workaround comment, leaves commented-out code, or leaves the old bad pattern in place. That bar is `no-comments`, `principle-subtract-before-you-add`, and `principle-encode-lessons-in-structure`.
