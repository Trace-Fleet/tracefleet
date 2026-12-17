# Preferred provider

- Health panel Switch writes the shared file. Tracefleet only reads it. Tracking: Trace-Fleet/tracefleet-health#7 and Trace-Fleet/tracefleet#57.
- Path: `TRACEFLEET_PREFERRED_PROVIDER_FILE`, else `$XDG_STATE_HOME/tracefleet/preferred-provider.json`, else `~/.local/state/tracefleet/preferred-provider.json`.
- Schema version 1. `provider` is `anthropic`, `xai`, `openai`, or `google`. `setAt` older than 24 hours is stale. Invalid JSON, wrong version, or unknown provider is ignored.
- Reader never writes, deletes, or repairs the file. A bad read does not fail the run.
- Precedence: explicit caller choice, then a valid fresh file, then the existing default.
- Replay default provider is `xai`. Live maps preferred `xai` to `grok` when that executable is on `PATH`. Other preferred providers map to `fixture`.
- Chief-of-staff attributes: `tracefleet.preferred_provider`, `tracefleet.preferred_provider.source`, `tracefleet.preferred_provider.ignored`, `tracefleet.provider`.
- Tests use temp dirs. Do not read or write the real `~/.local/state` file.

## Links
- [[index]]
- [[codebase/live-demo]]
