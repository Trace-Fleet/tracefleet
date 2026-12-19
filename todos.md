# Todos

<!-- next-id: 3 -->

## Inbox
1. [x] Wire a real SENTRY_DSN for tracefleet and prove an event arrives (pnpm smoke)
   Closed 2026-12-18. `pnpm smoke` now loads the repo-root `.env`; event `482206bbf6ae43abbe3198166bab803e` verified in Sentry org/project `tracefleet`.
2. [x] Integrate the Trace-Fleet/agent-otel-kit fork (GenAI + provenance attributes, cross-agent replay) into tracefleet
   Closed 2026-12-18, no code change. `packages/otel-spine` implements the GenAI and provenance attributes natively. Upstream [s3onghyun/agent-otel-kit](https://github.com/s3onghyun/agent-otel-kit) stays prior art only (see [NOTICE.md](NOTICE.md)). No Trace-Fleet/agent-otel-kit fork exists: it is not visible to the GitHub API, and the Trace-Fleet org has only `tracefleet` and `tracefleet-health`.
