# Dependency updates (GitHub Dependabot)

- Version updates come from `.github/dependabot.yml`. It covers `npm` and `github-actions`, weekly.
- Both ecosystems need `cooldown.default-days` of at least 7. Semgrep `p/default` rule `dependabot-missing-cooldown` and the zizmor `dependabot-cooldown` audit both fail CI on 5 days. For npm, 7 days also matches `minimumReleaseAge: 10080` in `pnpm-workspace.yaml`, which Semgrep `pnpm-minimum-release-age` requires.
- Dependabot puts a dependency in the first group that matches it. `codeql-action` must stay above `github-actions-non-major`. It has no `update-types`, so majors stay grouped and every `github/codeql-action/*` step keeps one SHA.
- Dependabot does not update the `mise.toml` pins, the Semgrep container digest in `semgrep.yml`, the tool versions in `workflow-lint.yml`, or the Node and pnpm versions in `test.yml`. Bump them by hand. Move the Node and pnpm pins in `mise.toml`, `package.json`, and `test.yml` in one PR.
- Schema check: `uvx check-jsonschema --builtin-schema vendor.dependabot .github/dependabot.yml`. It does not catch a short cooldown.
- History: Mend Renovate replaced Dependabot in #62 on 2026-12-19. Ryan chose native Dependabot again on 2026-12-21. Do not run both.
