# reframe: provenance attributes on tracefleet spans

skill: pstack `/reframe`, followed as written.
sources read (read-only): Trace-Fleet/tracefleet main `e134aeb` for link and merge status (`packages/otel-spine/src/{spans,export,provenance,replay}.js`, `packages/otel-spine/test/provenance.test.js`, `pnpm replay` on `packages/otel-spine/test/fixtures/grok-1.0.106`). An earlier pass on main `54c597b` read HANDOFF.md, README.md, docs/evidence/milestone-1.md, `packages/otel-spine/src/{spans,replay,attach,export,identity,traceparent,decode-logs}.js`, and `test/privacy.test.js`. PR #18 merged as `01c1e24` (head `064d4ce`). The schema example is on main at `packages/otel-spine/test/fixtures/grok-code-schema-example.json`. The committed scrubbed capture `packages/otel-spine/test/fixtures/grok-1.0.106` (grok 1.0.106, `f5c6f2a85b5a`) was taken on il00k on 2026-12-10 and decoded with the repo's own decoder. It replaces grok-1.0.100. Also read: the Grok CLI monitoring guide; OTel GenAI semconv repo at `e008af4` (2026-12-09 10:55 PM ET); OTel spec; W3C PROV-DM; SLSA v1.2; OpenLineage.

## what the code records on main `e134aeb`

`pnpm replay` on `packages/otel-spine/test/fixtures/grok-1.0.106` prints five spans. The tree lists parents and span ids. Links are in the JSONL file named on the last line (`jsonl=<temp>/spans.jsonl`).

```
invoke_agent chief-of-staff > subagent worker > invoke_agent worker > chat grok-4.7 > execute_tool run_terminal_command
trace=00000000000000000000000000000001
invoke_agent chief-of-staff trace=00000000000000000000000000000001 span=0000000000000002 parent=-
  subagent worker trace=00000000000000000000000000000001 span=0000000000000003 parent=0000000000000002
    invoke_agent worker trace=00000000000000000000000000000001 span=0000000000000004 parent=0000000000000003
      chat grok-4.7 trace=00000000000000000000000000000001 span=0000000000000005 parent=0000000000000004
        execute_tool run_terminal_command trace=00000000000000000000000000000001 span=0000000000000006 parent=0000000000000005
```

`createIds()` starts at 1, and this fixture does not claim log span ids, so those ids are stable. The JSONL has five rows. `subagent worker` (`0000000000000003`) has one link:

```json
{"traceId":"00000000000000000000000000000001","spanId":"0000000000000006","attributes":{"tracefleet.prov.relation":"used"}}
```

That `spanId` is `execute_tool run_terminal_command`. The other four rows have `links: []`. This capture has one tool span, so `linkEarlierTools` adds nothing here.

| span | attributes | links |
| --- | --- | --- |
| `invoke_agent chief-of-staff` | gen_ai.operation.name, gen_ai.agent.name, tracefleet.delegated_to | `[]` |
| `subagent worker` | gen_ai.operation.name=invoke_agent, gen_ai.agent.name, gen_ai.conversation.id, tracefleet.delegated_by, tracefleet.prompt.id, tracefleet.session.id | one, to the tool span, `tracefleet.prov.relation=used` |
| `invoke_agent worker` | gen_ai.operation.name, gen_ai.agent.name, gen_ai.conversation.id, tracefleet.delegated_by, tracefleet.session.id; events grok_code.session_start, grok_code.model_switched, grok_code.session_end | `[]` |
| `chat grok-4.7` | gen_ai.operation.name, gen_ai.request.model, gen_ai.provider.name, gen_ai.usage.input_tokens, gen_ai.usage.output_tokens, cost_usd_micros, gen_ai.conversation.id, tracefleet.prompt.id, tracefleet.session.id | `[]` |
| `execute_tool run_terminal_command` | gen_ai.operation.name, gen_ai.tool.name, gen_ai.tool.call.id, gen_ai.conversation.id, tracefleet.prompt.id, tracefleet.session.id | `[]` |

- `spans.js:116` sets `links: []` on the span `openSpan` returns. `provenance.js` `linkUsed` appends `{traceId, spanId, attributes}`. `export.js` writes `links` into JSONL (`serializeSpan` line 36, `serializeLinks` line 46) and into the OTLP span (line 87). `provenance.test.js:52` checks that this fixture keeps the five-span parent chain and exports the usage link in JSONL and OTLP.
- `spans.js` defines a `skill` kind (`skill <name>`, `tracefleet.skill.name`), but neither replay nor attach opens one.
- the native Grok log records carry ids and counts only: `session.id`, `prompt.id`, `tool_use_id`, `prompt_length`, `response_length`, tokens, `stop_reason`, and on `tool_decision` the permission fields `decision`, `access_kind`, `permission_mode`, `source`. no prompt text, no tool arguments, no file paths, no skill names, and empty `trace_id`/`span_id`.
- the Grok CLI guide says the stream is "Content-free by default" and lists gates: `OTEL_LOG_USER_PROMPTS` (prompt text), `OTEL_LOG_TOOL_DETAILS` (tool_parameters preview, file_path, verbatim `skill.name`), `OTEL_LOG_TOOL_CONTENT` (tool_input, tool_output). [grok monitoring guide](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/24-monitoring-usage.md)
- the schema example's `grok_code.skill_activated` has only `skill_source` and `trigger`; no skill name.

## candidate problems

| # | problem | term | distinguishing sign |
| --- | --- | --- | --- |
| A | record which inputs (prompt, skill, memory, file version, earlier tool result or span) were used by a delegation or tool call, by id, link or digest | **usage** (W3C PROV) | a replay can list the inputs of a span without any content text |
| B | record the model's stated reason for choosing X | **rationale** (no telemetry standard found) | needs prompt/response/reasoning text; the native stream has lengths and token counts only |
| C | record who delegated to whom and under what permission | **attribution / delegation** | already on spans: tracefleet.delegated_by/to, tracestate `tracefleet=delegator:...`, and tool_decision `decision`/`source` |

**pick: A, usage.** the operator's list ("instruction, skill, memory or file version, prior span or tool result") is a list of inputs, which is what usage names. B can't be answered from the data we capture, and C is already mostly built. A's "why" is answered by pointing at inputs, not by storing a reason.

## terms, ranked by how much each changes what gets built

1. **usage (PROV `used`)**: an activity beginning to use an entity, so the activity can be affected by it. names "from what inputs". [PROV-DM](https://www.w3.org/TR/prov-dm/) ("Usage is the beginning of utilizing an entity by an activity"). ask an agent for: "for each delegation and tool span, record which entities it used (prompt, skill, memory record, file, earlier tool result), each as a reference".
2. **span link**: an OTel link from a span to another causally related span in the same or a different trace, separate from the parent. names "prior span or tool result led to". [OTel overview, links between spans](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/overview.md#links-between-spans). ask: "add a `links` array to the span model and to the OTLP payload, and link a decision span to the spans that produced its inputs".
3. **content-free default / content gates**: Grok exports metadata only unless a gate is turned on. names the limit on "instruction" and "tool result". [grok monitoring guide](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/24-monitoring-usage.md). the GenAI semconv has the same idea: content attributes are "gated by an explicit user opt-in". [content capture](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-spans.md#content-capture-configuration). ask: "build provenance from ids, links and digests; never require content; if a gate is on, store content by reference, not inline".
4. **resolved dependency (SLSA)**: the exact artifacts a process actually used, recorded with a digest, e.g. the commit a repo URI resolved to. names "file version". [SLSA v1.2 build provenance](https://slsa.dev/spec/v1.2/build-provenance) (Status: Approved). ask: "for each skill or instruction file used, record its source URI plus the git revision or content hash it resolved to".
5. **content reference (`gen_ai.input.messages_ref`, `gen_ai.system_instructions_ref`)**: an absolute URI pointing at stored input or system instructions instead of copying them. names "which instruction". [gen_ai.input.messages_ref](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md#gen-ai-input-messages-ref). ask: "when content exists, point to it with a ref; don't inline it on the span".
6. **skill identity (`gen_ai.skill.name`, `gen_ai.skill.source.uri`)**: the standard names for the Agent Skill loaded. names "skill". [gen_ai.skill.name](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md#gen-ai-skill-name), [load skill span](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/execute-tool.md#agent-skills). ask: "map `tracefleet.skill.name` to `gen_ai.skill.name`, and add `gen_ai.skill.source.uri` when known".
7. **memory record id (`gen_ai.memory.record.id`, `gen_ai.memory.store.id`)**: ids of memory records and stores in a memory operation. names "memory". [gen_ai.memory.record.id](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md#gen-ai-memory-record-id). ask: "record memory ids only; never memory text". note: the native stream has only `memory_enabled` (true in the fixture), no record ids.
8. **derivation (PROV `wasDerivedFrom`)**: one entity transformed from, updated from, or built on another entity. names the output side: "the worker's answer derived from". [PROV-DM](https://www.w3.org/TR/prov-dm/). ask: "link an output to the inputs it was built from, not only record that they were used".
9. **content-addressed name (hash)**: identify a digital object by a hash of its content. names "file version" when there's no git. [RFC 6920](https://www.rfc-editor.org/rfc/rfc6920.html). the OTel attribute is `artifact.hash`. [vcs/artifact registry](https://github.com/open-telemetry/semantic-conventions/blob/main/docs/registry/attributes/artifact.md). ask: "hash the skill/instruction file at the time it was read".
10. **parent vs link**: a parent is the one enclosing operation; links are other causal relations. names why provenance must not be stuffed into `parentSpanId`. [OTel trace API](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/trace/api.md#specifying-links). ask: "keep the chief-of-staff -> worker parent chain as is; put provenance on links".
11. **log-to-span correlation**: OTLP log records have optional `trace_id`/`span_id`. names why the native stream can't join by id (both empty in the capture). [OTLP logs proto](https://github.com/open-telemetry/opentelemetry-proto/blob/main/opentelemetry/proto/logs/v1/logs.proto). ask: "correlate by `prompt.id`, `tool_use_id` and `event.sequence`, as attach.js already does".
12. **TraceQL link scope**: Tempo can search links with `{ link:spanID = "..." }`. names "replay can answer why". [TraceQL intrinsics](https://grafana.com/docs/tempo/latest/traceql/construct-traceql-queries/). ask: "prove links arrived in Tempo with a `link:spanID` query".

## neighboring fields

- **software supply chain (SLSA / in-toto)**: carries over resolved dependencies with digests, and "where, when, how produced". breaks: builds are meant to be reproducible; agent runs aren't, and SLSA provenance is a signed attestation, not span data. terms back: resolved dependency.
- **data lineage (OpenLineage)**: carries over job/run/dataset, where a job consumes or produces datasets. breaks: datasets are tables and files, not instructions, skills or model outputs, and OpenLineage is its own event format. [OpenLineage object model](https://openlineage.io/docs/spec/object-model/). terms back: usage-style input/output edges.
- **W3C PROV itself** is the vocabulary for all of this (entity, activity, agent, usage, derivation, attribution). breaks: it's an RDF/graph interchange model with no mapping to OTel span attributes or links, so tracefleet has to choose its own link-attribute names.

## not mentioned but should care about

- **no content exists to point at.** the fixture and the default stream have lengths, not text. the provenance PR should be useful with zero content.
- **grok_code.tool_decision is a permission decision** (`decision=allow`, `source=config` on the 1.0.106 capture), not the model's reason for calling the tool. don't label it "why".
- **privacy tests**: `privacy.test.js` fails if committed files contain identity attribute names or email addresses. content gates would add file paths and prompt text; keep scrubbing.
- **skill kind is unused by replay and attach.** `spans.js` has a skill span kind. `attach.js` keeps `skill_activated` as an event on the worker. This fixture opens no skill span.
- **exporter**: `export.js` writes `links` from `serializeSpan` (line 36, `serializeLinks` at line 46) and from the OTLP span (line 87). `provenance.test.js:52` checks the JSONL row and the posted OTLP body.
- **#18 merged** as `01c1e24` on 2026-12-10 (head `064d4ce`). The schema example is on main at `packages/otel-spine/test/fixtures/grok-code-schema-example.json`. Usage links landed in #20 (`ae57472`), also on main. A follow-up branches from main, which already contains #18 and #20.

## description, rewritten

"tracefleet should record **usage** for each delegation and tool call: the entities (prompt, system instructions, skill, memory record, file version, earlier tool result) the span used. inputs that are spans are recorded as OTel **span links** carrying a relation value; inputs that are files or skills are recorded as **resolved dependencies** with a source URI plus git revision or content hash; content, when a Grok content gate is on, is pointed to by a **content reference**, never inlined. the existing parent chain and delegation attributes stay. a replay answers 'why did the worker do X' by listing X's used inputs, and Tempo can find spans linked to a given input with `{ link:spanID = ... }`."

## concrete changes for the provenance PR

On main as of `e134aeb` (#20, `ae57472`). The fixture replay above shows the delegation link. `linkEarlierTools` links a later tool in the same prompt to the earlier tool. This capture has one tool span, and that span's `links` is `[]`.

| change | standard? | spec |
| --- | --- | --- |
| add `links: [{traceId, spanId, attributes}]` to the span model, `serializeSpan`, and OTLP `Span.links` | standard structure | [OTLP Link](https://github.com/open-telemetry/opentelemetry-proto/blob/main/opentelemetry/proto/trace/v1/trace.proto) |
| link attribute naming the relation, value `used` (e.g. `tracefleet.prov.relation=used`) | **tracefleet.* extension**: no OTel link-relation attribute found (OpenTracing `opentracing.ref_type` is deprecated/obsoleted) | PROV `used`: [PROV-DM](https://www.w3.org/TR/prov-dm/) |
| link a tool span to the earlier tool span whose result it used, and the worker/subagent span to the chief-of-staff delegation span only via parent (no change) | standard links | [links between spans](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/overview.md#links-between-spans) |
| `gen_ai.skill.name`, `gen_ai.skill.source.uri` instead of/alongside `tracefleet.skill.name` | standard (development) | [gen_ai.skill.name](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md#gen-ai-skill-name) |
| file/skill version: `vcs.ref.head.revision` (+ `vcs.repository.url.full`) or `artifact.hash` | standard | [vcs.ref.head.revision](https://github.com/open-telemetry/semantic-conventions/blob/main/docs/registry/attributes/vcs.md#vcs-ref-head-revision) |
| map `tracefleet.session.id` to also emit `gen_ai.conversation.id` (optional, low value) | standard (development) | [gen_ai.conversation.id](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md#gen-ai-conversation-id) |
| input content by reference: `gen_ai.input.messages_ref` / `gen_ai.system_instructions_ref`, only if a content gate is on | standard (development) | [gen_ai.input.messages_ref](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md#gen-ai-input-messages-ref) |

regression coverage on main: `provenance.test.js:52` checks that links survive JSONL and OTLP serialization and that the five-span parent chain is unchanged. The same file checks a later tool linking to an earlier tool.

## citations cut

none. every link above was opened and checked for the term. one downgrade: SLSA v1.1 provenance is marked "Retired", so SLSA v1.2 build provenance (Approved) is cited instead.
