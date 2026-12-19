# Dependency updates (Mend Renovate)

- Version updates come from `renovate.json`. `.github/dependabot.yml` is removed. GitHub Dependabot security alerts and security-update PRs are not governed by `renovate.json`.
- `minimumReleaseAge: "5 days"` with the default `internalChecksFilter: "strict"` suppresses branch creation for releases younger than 5 days. Verified in Renovate 45.43.5 (`workers/repository/process/lookup/filter-checks.js`, `workers/repository/update/branch/index.js`). `prCreation: "not-pending"` is not needed for this and would only wait on CI checks.
- Default `minimumReleaseAgeBehaviour` is `timestamp-required`. The npm, github-tags, and github-releases datasources supply release timestamps, so the cooldown covers npm, mise tools, and GitHub Actions.
- `"dependencyDashboard": true` is flagged for migration by `renovate-config-validator --strict`. Use `{ "enabled": true }`.
- `renovate-config-validator` is run with `npx --package renovate@latest`. The `re2` native module is missing locally, so regex validation falls back to RegExp and prints a warning. The config has no regexes.
- Renovate's local platform reads only git-tracked files. Stage a new `renovate.json` (`git add`, no commit) before a local dry run. The working dry run is `renovate --platform=local --dry-run=lookup --require-config=required --onboarding=false` with `RENOVATE_BASE_DIR` outside the repo and `GITHUB_COM_TOKEN` from `gh auth token`.
- `packageRules` apply in order and each match overrides earlier values. The `codeql-action` group rule must come after the GitHub Actions group rule.
- The GitHub Actions manager's `depName` is `owner/repo` (`github/codeql-action`). A subpath such as `/init` is kept in `pathSuffix`, so one `matchDepNames` entry covers init, analyze, and upload-sarif.
- Semgrep `p/default` rule `renovate-missing-minimum-release-age` checks only inside `packageRules`. A rule using `matchPackageNames`, `matchPackagePatterns`, or `matchDepTypes` must set its own `minimumReleaseAge`, and any value set there must be at least 7 days. The top-level `minimumReleaseAge: "5 days"` is not checked. The rules use `matchFileNames` and `matchDepNames` instead.
- Renovate also tracks the Semgrep container digest in `semgrep.yml`, and the actionlint and zizmor versions in `workflow-lint.yml`. Dependabot did not track these before.
- "Interactive mode" is not a Renovate term. The approval gate is `dependencyDashboardApproval`, which this config does not set.
