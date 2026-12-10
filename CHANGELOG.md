# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

There are no release tags. Package versions are `0.0.0`. Everything below is unreleased.

## [Unreleased]

### Added

- Live-demo verification skill at [`.cursor/skills/verify-live-demo/SKILL.md`](.cursor/skills/verify-live-demo/SKILL.md). It posts the fixture run, polls Tempo, and checks the five-span tree and a used link.
- Milestone 1 90-second demo video at [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4), linked from the README.
- Milestone 1 evidence in [docs/evidence/milestone-1.md](docs/evidence/milestone-1.md): squash merges #3, #6, #4, and #5, replay trace `c00182b3d004fe45633de82a97d9b21e`, the 90-second recording checksum, and the 2026-12-07 kill-switch retest. The recording file stays on the maintainer host; it is now also committed at [docs/demos/tracefleet-demo-90s.mp4](docs/demos/tracefleet-demo-90s.mp4).
- Open-source docs: README, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, SUPPORT, NOTICE, this changelog, issue templates, and a pull request template. The README covers the milestone 1 replay, the example trace, and the noodle stop.
- Loopback Grafana 13.3.2 and Tempo 3.1.1 replay under `ops/observability`. User processes on `127.0.0.1`, binaries not vendored. Dashboard `http://127.0.0.1:3001/d/tracefleet-replay`. Trace `c00182b3d004fe45633de82a97d9b21e`.
- User systemd units `tracefleet-tempo.service`, `tracefleet-grafana.service`, `tracefleet-live.service`, and `tracefleet-observability.target`, installed by `ops/bin/install-observability-units`. The script does not enable or start them.
- `@tracefleet/otel-spine`: chief-of-staff to worker replay, W3C `traceparent` propagation, GenAI span attributes, owner-only JSONL export, and optional OTLP (`181ecba`).
- `@tracefleet/alias-sync`: report-only alias diff.
- `@tracefleet/telemetry`: Sentry init, disabled when `SENTRY_DSN` is unset.
- mise and pnpm workspace, noodle user unit, comment check, regression-test check, and CodeQL.
- Skill and brain files from `potetos-for-everyone` 0.1.0 and brainmaxxing `ec4d8e4`. See [NOTICE.md](NOTICE.md).

### Changed

- The noodle unit on `main` does not open a browser when it starts.
- Local Tempo OTLP HTTP listens on `127.0.0.1:4319`. `load-spans` posts there by default.

### Fixed

- `packages/otel-spine/demo/live-demo.mjs` binds an ephemeral loopback port for the one-shot grok log receiver.
- Grafana's Tempo datasource is installed as catalog plugin 13.5.1 before Grafana starts. The replay dashboard queries by trace id over the last 6 hours, and fixture spans are shifted onto the run clock.
- `xdg-open` keeps the opened tab, its fragment, and one lock (`79bbd3f`).
- Replay span ids stay unique across a spawned worker, and the JSONL file is created with mode `0600` (`181ecba`).
- `alias-sync` exits 2 when the live alias file cannot be read, and it keeps bash quoting rules.
