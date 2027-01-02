# Authoritative memory revisions and private evaluation

**Status** Accepted for implementation, 2026-12-30. Deployment requires the database changes below.

## Decision

Only the current, authorized revision of a memory can supply evidence to a new turn. Supabase owns consent, revision history and erasure state. Mem0 and Qdrant return search candidates. A missing or unreadable authority disables personal recall and ingest.

A read starts with the authenticated profile. The server records the owner's generation when admitting work, including queued turns and realtime sessions. The account switch is the upper bound. A turn can narrow permission. An absent stamp on deferred work never implies consent. The service rechecks before dispatch, publication and reuse. A completed revocation cannot recall a request already sent to an external service.

## Data and failure boundaries

- A new record has an opaque identity and an encrypted envelope bound to the owner, record id and revision. Inferred excerpts, assistant drafts, approved imports and user corrections retain distinct source information. The application does not attribute existing facts to the user. Existing direct points and validated migration chunks are read as legacy evidence until an owner action creates the first managed revision.
- A new or corrected vector is an immutable search candidate. Its payload contains a pointer and no fact text. A lease brackets the external upsert. The owner transaction compares the generation and revision before publishing the pointer. If its acknowledgement is lost, retrying the same source event checks the record first. Unreferenced markers cannot supply evidence. A timeout may leave a marker behind.
- Every committed mutation advances the owner sequence used for search caching. Corrections, archives, restores, erase transitions and consent changes also advance the generation and invalidate generated views. An independent append does not cancel other pending additions. Historical validity periods can still be inspected in Settings.
- A correction replaces the applicable claim and retains the prior revision for inspection. Restore reactivates the last archived revision. An archive keeps the history and immediately removes the item from recall. A separate confirmation starts permanent erasure.
- Erasure removes the envelope including its history in the first transaction. A content-free tombstone prevents late writes. The owner can retry a pending purge, including a lost acknowledgement or partially removed set of verified chunks. Index absence is checked in the active collection for that owner and source. A live lease delays confirmation. Old vector collections, backups and pre-existing Mem0 histories are outside this verification.
- The app strips hidden activation, lookup and filing payloads on replay and stops writing new fact snapshots. Previously generated profiles and summaries can supply context only for an untouched account or when the current generation and the exact content both match a server stamp. Newly stored turns carry their admission generation or an explicit exclusion inside the encrypted message. Both initial and incremental summaries exclude opted-out turns. After a change, summaries require the new generation and a database timestamp after the cutoff, including for replies delivered late. Settings withholds a superseded profile from the current view. Owners can inspect the earlier version separately without reactivating it. Historical copies can remain in storage. Original conversations, user-authored documents and separately shared feedback have independent retention. No retrospective classifier can identify every paraphrase in ordinary prose.
- Encrypted cache entries from earlier generations are unreachable for subsequent authorized reads and expire under their original retention policy. A browser that has already displayed information cannot be remotely cleared by an offline request.

## Review and evaluation

Personal review is an on-demand, deterministic read of the owner's current evidence. It accepts a change cursor, returns cited proposals and reports omitted groups when bounded discovery truncates work. It has no apply operation, background schedule or remote model. Uncertain evidence requires clarification. No review action can change an item.

The admin lab uses the existing admin profile gate for its page, run list, execution, artifacts, comparisons, export and side chat. The private evaluation table is accessible only from server code. Only the versioned fictional fixture suite is accepted. Simulation uses local proxies. An explicitly selected Gateway run uses a decision model for screening and the same librarian across review arms. Calls constrain providers and request zero retention. Missing or contradictory route confirmation stops further dispatch. Provider metadata cannot establish contractual retention or authorize personal review.

The run stores its fixture and policy versions, per-case evidence, outcomes, failures, measured timing and cost provenance. Answer probes score evidence available in a fictional context. They cannot establish live answer quality. The assistant receives bounded run evidence and the administrator's questions without tools, live memory or thread persistence.

## Deployment and rollback

Apply [the lifecycle migration](../../migrations/memory_lifecycle.sql) and [the evaluation migration](../../migrations/memory_evals.sql) through the normal migration process before routing traffic. Both are additive and repeatable. They require existing profiles, the standard database roles and the existing server encryption configuration. No personal data backfill is required.

Drain older workers and deployments that can read the index directly before accepting lifecycle changes. During an incident, disable affected memory entry points and retain the authority tables, keys and tombstones. A rollback to direct vector reads after revocation could expose old data.

The isolated SQL checks use a disposable database with fictional profiles. The existing database test job runs the same assertions. See the [memory layer contract](../../../lib/memory/README.md) for test entry points.
