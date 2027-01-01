# Memory layer

Read the [revision and deployment decision](../../docs/architecture/decisions/20261230-memory-revisions.md) before changing retrieval, ingest, consent, history or erasure.

## Server boundaries

| Module | Responsibility |
| --- | --- |
| `actions.ts` | Browser-callable reads for the current signed-in owner. Only query and limit can come from the browser. |
| `operations.ts` | Server-only rate limits and schema validation. Trusted callers supply a server-resolved owner. Compatibility delete and wipe operations archive. |
| `lifecycle/handler.ts` | Owner management API. Checks same origin, identity, request shape, generation, revision and explicit erasure confirmation. Responses are private and uncached. |
| `lifecycle/service.ts` | Snapshot, read-only review, idempotent creation, correction, archive, restore and verified purge. |
| `lifecycle/authority.ts` | Service-role database adapter and authenticated encryption of every managed revision. |
| `store.ts` and `lifecycle/index-store.ts` | Search candidates, owner checks, logical legacy identities and immutable index pointers. Only authorized adapters may access unfiltered storage. |
| `lifecycle/ingest.ts` | Bounded extraction of verbatim statements from user messages. Never gives Mem0 permission to infer an update or delete. |
| `lifecycle/derivatives.ts` and `lifecycle/transcript.ts` | Check provenance of generated context and strip historical memory tool results. |
| `dream/` | Deterministic candidate discovery from a current owner snapshot. Returns proposals without modifying the store. |

A failed authority lookup closes access to personal context. Memory-off still permits the owner to inspect, archive or explicitly erase stored records. It prevents recall, filing, review, correction and restore. A read of an archived item is a management action.

The [particles prototype](../../app/sandbox/prototypes/memory-ingest/README.md) is a Delphi client. Its transient filing receipt identifies the exact revision that Undo can archive. The [admin evaluation lab](../../app/admin/memory-evals/page.tsx) uses independent fictional data. Its read-only conversation never enters the regular chat pipeline.

### Quality events (`quality-events.ts`, `feedback.ts`, `daily-rollups.ts`)

- **Role:** Content-free ingest telemetry, plus explicit user votes, optional approved notes, and optional explicitly shared memory copies.
- **`recordMemoryEvent`:** Structured `console.info` JSON plus optional Supabase insert into `memory_quality_events`.
- **`feedback.ts` / `feedback-service.ts`:** One current up/down vote per user and memory ID. Server actions authenticate and validate ownership. Only an explicit approval action writes a note, encrypted before storage; draft conversations are never persisted. Automatic Delphi flags do not write feedback.
- **`computeDailyRollupsForUser`:** Aggregates events into `memory_quality_daily` (delete rate, size percentiles, feedback ratios).
- **Admin dashboard:** [`app/admin/memory-quality`](/app/admin/memory-quality). Access requires an explicit `admin=true` profile. Cross-user access returns current vote totals, approved notes, and explicitly shared memory copies, without retrieving live memory or chat content. Voluntary vote counts do not estimate overall memory accuracy.
- **User controls:** Memory card popover and Settings → Memory → Your memory feedback. Changing a vote clears its note. Archiving or erasing memory retains separately submitted feedback. Note editing and feedback removal remain available in Settings. Mutations use row ID and revision to reject stale changes.

See [deployment and encryption notes](../../docs/memory-feedback.md) for both SQL migrations.

## Verification

Run `bun run test:unit` and `bun run test:integration` using the standard preloads. Run `bash scripts/test-memory-lifecycle-db.sh` with the existing local Postgres 17 Docker image for standalone SQL checks. To check an entire offline run across a database restart, use `bun run test:unit tests/fixtures/memory-evaluation-postgres.test.ts` with the same image. The database CI job also exercises the migrations inside its disposable Supabase fixture.

| Coverage | Tests |
| --- | --- |
| Ownership, rates and current-user actions | `tests/unit/memory-operations.test.ts` and `tests/fixtures/memory-rate-limits.test.ts` |
| Revisions, consent, retries, history and erasure | `tests/unit/memory-lifecycle.test.ts`, `tests/unit/memory-lifecycle-index.test.ts` and `tests/sql/memory-lifecycle.sql` |
| Encryption, source attribution, cache and replay | `tests/fixtures/memory-storage.test.ts` and `tests/unit/memory-derivatives.test.ts` |
| Real controls with fictional responses | `tests/integration/memory-lens.test.ts` and `tests/integration/delphi-memory-receipts.test.ts` |
| Review proposals and offline evaluation | `tests/unit/memory-dream-review.test.ts` and `tests/unit/memory-evaluation-*.test.ts` |
| Admin page, run store, artifacts, export and read-only chat | `tests/integration/admin-memory-evals.test.ts` and `tests/unit/admin-memory-evals.test.tsx` |
| Serialized Gateway provider and retention restrictions with intercepted network calls | `tests/integration/memory-evaluation-gateway.test.ts` |
| Feedback and independent retention | `tests/unit/memory-feedback*.test.ts*` and `scripts/test-memory-feedback-db.sh` |
