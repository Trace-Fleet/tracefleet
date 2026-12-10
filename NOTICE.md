# Notices

This file records what was copied, what was only used as prior art, and the licenses of locked dependencies. It is not a second license for the whole repository. The project license is [LICENSE](LICENSE): MIT, copyright line `Copyright (c) 2026 Trace Fleet`, from the initial commit `8c243ce`. That file is unchanged.

Comparisons below are SHA-256 of whole files, plus a line check for source lines of 60 characters or more. They cover one snapshot of each upstream default branch, not every historical commit. This repository has no commit that imports either tree.

## Prior art / inspiration (no code used)

These repositories were evaluated while the spine was written. No file in this tree is byte-identical to a file in either snapshot. No source line of 60 characters or more from either tree appears here, except the standard MIT permission notice noted under hermes-otel. Their copyright lines are not added to LICENSE, and their Apache-2.0 text is not copied into this repository.

| Project | URL | Snapshot compared | License | Result |
| --- | --- | --- | --- | --- |
| agent-otel-kit | https://github.com/s3onghyun/agent-otel-kit | [`fb115fe62993f5eaa8bc648ee5f37151c489d892`](https://github.com/s3onghyun/agent-otel-kit/commit/fb115fe62993f5eaa8bc648ee5f37151c489d892) (`docs: add brew trust step for Homebrew 6.0+ tap trust`, 2026-12-01) | Apache-2.0. The LICENSE appendix copyright line is the unfilled template `Copyright [yyyy] [name of copyright owner]`. Author login `s3onghyun`. Go collector stack. | 92 upstream files, 0 identical. Not a code base for `packages/otel-spine`. |
| hermes-otel | https://github.com/briancaffey/hermes-otel | [`ead500947cffdfc8307ec55fb150d9fbc720e781`](https://github.com/briancaffey/hermes-otel/commit/ead500947cffdfc8307ec55fb150d9fbc720e781) | Apache-2.0. Python plugin. | 1534 upstream files, 0 identical. |

The only shared long lines with hermes-otel are the standard MIT permission sentences in this repository's LICENSE and in `docker-compose/lgtm/grafana-dashboards/LICENSE-claude-code-metrics-prometheus.txt` inside that snapshot. The copyright line in this repository is `Copyright (c) 2026 Trace Fleet`, not a line from that file.

`git log` has no commit subject that names either repository. The names appear in [HANDOFF.md](HANDOFF.md), `brain/codebase/grok-native-otel.md`, and `todos.md` as evaluation notes.

### Specifications and libraries that were not copied

- [W3C Trace Context](https://www.w3.org/TR/trace-context/), Recommendation 23 November 2021. `packages/otel-spine/src/traceparent.js` parses a version `00` `traceparent` (`00-<32 hex>-<16 hex>-<2 hex>`). This repository does not vendor the specification text.
- [OpenTelemetry GenAI semantic conventions](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/). The attribute registry now points at [open-telemetry/semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai) (Apache-2.0). The spine sets `gen_ai.operation.name`, `gen_ai.agent.name`, `gen_ai.request.model`, `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.skill.name`, `gen_ai.skill.source.uri`, `gen_ai.conversation.id`, and `gen_ai.input.messages_ref`. It does not vendor that repository. Span links follow the OTLP `Span.Link` fields (`trace_id`, `span_id`, attributes) in the JSON names the exporter already uses. `@opentelemetry/api` `Link` is `{ context, attributes }`, and no package maps W3C PROV `used` onto an OTel link, so the spine serializes the array itself and sets `tracefleet.prov.relation=used`.
- [OpenTelemetry JavaScript](https://github.com/open-telemetry/opentelemetry-js) is Apache-2.0. `packages/otel-spine` does not depend on it. `@opentelemetry/api@1.10.0` is in the lockfile because `@sentry/node` depends on it. See the dependency list below.
- [Grafana](https://github.com/grafana/grafana) is AGPL-3.0. [Grafana Tempo](https://github.com/grafana/tempo) is AGPL-3.0-only, with Apache-2.0 exceptions for `operations/` and `pkg/tempopb` recorded in [Tempo's LICENSING.md](https://github.com/grafana/tempo/blob/main/LICENSING.md). Neither binary nor source tree is in this repository. `ops/observability` configures them as local loopback processes.
- [noodle](https://github.com/poteto/noodle) v0.1.5 ([`eaa1d5cce36f73e33e81d4855bb2fc47e33d0b24`](https://github.com/poteto/noodle/commit/eaa1d5cce36f73e33e81d4855bb2fc47e33d0b24)) is MIT, `Copyright (c) 2026 Lauren Tan`. `mise.toml` pins `github:poteto/noodle` at `0.1.5`. The CLI source is not vendored. Two adapter scripts were copied; those are listed under copied code. The skill at `.agents/skills/noodle/` is not byte-identical to any file in that tag.
- [pstack](https://github.com/cursor/plugins/tree/main/pstack) is MIT, `Copyright (c) 2026 Lauren Tan` ([LICENSE](https://github.com/cursor/plugins/blob/main/pstack/LICENSE)). This repository does not contain a copy of the pstack tree. The skill files that were copied came from `potetos-for-everyone`, whose license names portions derived from pstack. See the next section.

## Copied or derived

### potetos-for-everyone 0.1.0

Published tarball: <https://registry.npmjs.org/potetos-for-everyone/-/potetos-for-everyone-0.1.0.tgz>

npm `gitHead`: [`f494e1ab9f275a7c93cdb0389f0c99ac22df389e`](https://github.com/TheOnlyFusionCube/potetos-for-everyone/commit/f494e1ab9f275a7c93cdb0389f0c99ac22df389e)

Repository: <https://github.com/TheOnlyFusionCube/potetos-for-everyone>

The bytes compared are the files in that tarball's `skills/` directory, not a fresh clone of `gitHead`. `tools/bootstrap.sh` pins `POTETOS_PIN="0.1.0"`. The squash commit `c958e01` records the install. Every file under the package `skills/` directory is present at `.agents/skills/<same relative path>`.

67 files are byte-identical. These three were edited in this repository:

- `.agents/skills/principle-model-the-domain/SKILL.md`: the description is wrapped in quotes.
- `.agents/skills/create-verification-skill/SKILL.md`: steps were added so a fix's test fails before the change and so the old pattern is removed.
- `.agents/skills/maintain-verification-skill/SKILL.md`: the same steps were added.

These paths under `.agents/skills/` are not in that package: `verify-alias-sync/`, `schedule/`, `pr-sampler/`, `fleet-check/`, `execute/`, `noodle/`, and the brainmaxxing skills in the next section.

`AGENTS.md` in this repository is the short install marker, not a copy of the package `AGENTS.md`. The `potetos-for-everyone` block at the top of `CLAUDE.md` and `AGENTS.md` is that marker.

The package is an adaptation of pstack, not a verbatim mirror. The 0.1.0 tarball names two pstack commits. Both are relevant. They are not two skill trees.

- Initial adaptation baseline, from the package `NOTICE.md`: [`d7cde2b84eadbcd6fd890302c876f4436ccb6d82`](https://github.com/cursor/plugins/commit/d7cde2b84eadbcd6fd890302c876f4436ccb6d82) (2026-09-08T00:00:12Z). Message: `pstack: replace semicolons, em dashes, and connector colons in skill prose with periods or commas (#331)`. It edits 65 markdown files under `pstack/`. potetos commit [`ec65ed59a05a`](https://github.com/TheOnlyFusionCube/potetos-for-everyone/commit/ec65ed59a05a) (2026-09-08T08:18:59Z, `Init upload`) wrote that pin into `NOTICE.md` and into `UPSTREAM.json`. `NOTICE.md` was not edited again through 0.1.0.
- Sync baseline, from `UPSTREAM.json` in the same tarball: [`71ed0d1076fec562c1b74ee353121a8d00f75382`](https://github.com/cursor/plugins/commit/71ed0d1076fec562c1b74ee353121a8d00f75382) (2026-09-08T05:16:53Z). Message: `chore(pstack): bump to 0.15.0 and sync README/docs counts (#333)`. It is one commit ahead of `d7cde2b` and edits `pstack/.cursor-plugin/plugin.json`, `pstack/README.md`, and three files under `pstack/docs/guide/`. It does not edit `pstack/skills`. potetos commit [`f096f6155708`](https://github.com/TheOnlyFusionCube/potetos-for-everyone/commit/f096f6155708) (2026-09-08T23:08:19Z, `feat: sync upstream pstack 0.15.0 and provide zero-friction installer defaults`) changed `UPSTREAM.json` `baseline_commit` from `d7cde2b` to this commit. That value is what 0.1.0 ships. `UPSTREAM.json` is the later of the two pin files.

`git diff d7cde2b 71ed0d1 -- pstack/skills` is empty, so the skill bytes are the same at both pins. The 70 files in the tarball `skills/` directory all exist under `pstack/skills` at that tree, and none of the 70 are byte-identical to pstack. 52 other paths under `pstack/skills` (references and scripts) are not in the tarball. Of those 70, 67 match this repository byte for byte and the three listed above were edited here.

Upstream license text, preserved for the copied skill files:

```
MIT License

Copyright (c) 2026 Lauren Tan (portions derived from pstack)
Copyright (c) 2026 potetos-for-everyone contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### brainmaxxing [`ec4d8e43dee639d6f5d94aed3ca16af7b298ecfc`](https://github.com/poteto/brainmaxxing/commit/ec4d8e43dee639d6f5d94aed3ca16af7b298ecfc)

Repository: <https://github.com/poteto/brainmaxxing>

The install is named in commit `267c819` on `origin/foundation/scaffold` and is inside the squash `c958e01` on `main`. `reflect` was installed as `brain-reflect` so it would not replace the pstack `reflect` skill.

Byte-identical to that commit:

- `.agents/skills/review/SKILL.md`
- `.agents/skills/plan/SKILL.md`
- `.agents/skills/brain/SKILL.md`
- `.agents/skills/meditate/SKILL.md`
- `.agents/skills/meditate/scripts/snapshot.sh`
- `.agents/skills/meditate/references/agents.md`
- `.agents/skills/ruminate/scripts/extract-conversations.py`
- `brain/principles.md`
- `brain/principles/*.md` (every principle note in that commit)
- `brain/plans/index.md`

Edited after the copy:

- `.agents/skills/brain-reflect/SKILL.md` (from `reflect/SKILL.md`): the skill name is `brain-reflect`.
- `.agents/skills/ruminate/SKILL.md`: one sentence says `brain-reflect` instead of `reflect`.
- `brain/index.md`: edited in this repository after the copy.
- `.claude/hooks/auto-index-brain.sh`: rewritten so the index rebuild reads the hook payload and runs when the path is under `brain/`.
- `.claude/hooks/inject-brain.sh`: the leading comment was removed.
- `.claude/settings.json`: `SessionStart` also matches `compact` and `clear`. `PostToolUse` matches `Write|Edit|MultiEdit` instead of `brain/`.
- `CLAUDE.md`: the potetos install block was prepended. The Brain section matches the upstream file.

Upstream license text, preserved for those files:

```
MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### noodle 0.1.5 adapter scripts

Tag `v0.1.5`, commit `eaa1d5cce36f73e33e81d4855bb2fc47e33d0b24`. <https://github.com/poteto/noodle>

Byte-identical:

- `adapters/backlog-sync` from `defaults/adapters/backlog-sync`
- `adapters/backlog-done` from `defaults/adapters/backlog-done`

Edited in this repository after the copy:

- `adapters/backlog-add`
- `adapters/backlog-edit`

Not in that tag: `adapters/json-field`, `adapters/backlog.test.sh`.

The same MIT license and `Copyright (c) 2026 Lauren Tan` as the brainmaxxing block above apply to the two identical adapter scripts. The permission notice is the MIT text in that block.

## Dependencies

Licenses are the `license` field on each package's npm registry page for the version in `pnpm-lock.yaml`. Direct dependencies are the `dependencies` fields in `package.json`.

### Direct

| Package | Range | Locked | License |
| --- | --- | --- | --- |
| `@sentry/node` | `^11.23.0` (`packages/telemetry/package.json`) | 11.23.0 | MIT |

`packages/otel-spine/package.json`, `apps/alias-sync/package.json`, and the root `package.json` have no `dependencies`. Root `packageManager` is `pnpm@12.26.0`.

The published `@sentry/node@11.23.0` LICENSE is MIT, `Copyright (c) 2023 Functional Software, Inc. dba Sentry`, and its third-party paragraph says the `sentry` CLI dependency is FSL-1.1-Apache-2.0. That CLI is the lockfile package `sentry@0.50.0` below. <https://cdn.jsdelivr.net/npm/@sentry/node@11.23.0/LICENSE>

### Transitive, from the lockfile, required by `@sentry/node@11.23.0`

| Package | License |
| --- | --- |
| `@opentelemetry/api@1.10.0` | Apache-2.0 |
| `@sentry/bundler-plugins@11.23.0` | MIT |
| `@sentry/conventions@0.37.0` | MIT |
| `@sentry/core@11.23.0` | MIT |
| `@sentry/opentelemetry@11.23.0` | MIT |
| `@sentry/server-runtime-injection@11.23.0` | MIT |
| `@sentry/server-utils@11.23.0` | MIT |
| `dotenv@17.4.2` | BSD-2-Clause |
| `glob@14.0.7` | BlueOak-1.0.0 |
| `minimatch@11.0.10` | BlueOak-1.0.0 |
| `brace-expansion@5.1.2` | MIT |
| `balanced-match@4.0.4` | MIT |
| `lru-cache@11.5.4` | BlueOak-1.0.0 |
| `path-scurry@3.0.3` | BlueOak-1.0.0 |
| `minipass@7.1.3` | BlueOak-1.0.0 |
| `@isaacs/nonrecursive-glob-match@1.1.0` | BlueOak-1.0.0 |
| `magic-string@1.4.5` | MIT |
| `@jridgewell/sourcemap-codec@1.6.0` | MIT |
| `oxc-parser@0.152.0` | MIT |
| `@oxc-project/types@0.152.0` | MIT |
| `sentry@0.50.0` | FSL-1.1-Apache-2.0 |

Optional platform packages of `oxc-parser`, each MIT on the registry: `@oxc-parser/binding-android-arm-eabi`, `binding-android-arm64`, `binding-darwin-arm64`, `binding-darwin-x64`, `binding-freebsd-x64`, `binding-linux-arm-gnueabihf`, `binding-linux-arm-musleabihf`, `binding-linux-arm64-gnu`, `binding-linux-arm64-musl`, `binding-linux-ppc64-gnu`, `binding-linux-riscv64-gnu`, `binding-linux-riscv64-musl`, `binding-linux-s390x-gnu`, `binding-linux-x64-gnu`, `binding-linux-x64-musl`, `binding-openharmony-arm64`, `binding-win32-arm64-msvc`, `binding-win32-ia32-msvc`, `binding-win32-x64-msvc`, all `@0.152.0`. The lockfile marks them `optional: true`.

### Package manager in the lockfile

`pnpm@12.26.0` is MIT. Each `@pnpm/exe.<platform>@12.26.0` package in the lockfile is MIT (16 platform builds). They are `packageManagerDependencies`, not application dependencies.

## To confirm

- `todos.md` still has an open item that names a `Trace-Fleet/agent-otel-kit` integration. That repository was not visible to the GitHub API used for this note (`scm_repo_not_accessible`). No such code is in this tree. `todos.md` was not edited.

## SPDX

Source files do not carry SPDX headers. The comment check allows a license line in the first 20 lines. Adding headers across the tree is not part of this change.
