# Structured agent bug intake

**Accepted on 2026-12-20** · COA-967

## Context

The [personal ticket tools](./20261016-connected-ticket-tools.md) act on the connected
user's workspace. Product feedback goes to a single team-owned project. Giving those tools
a shared workspace session would expose reads and updates to callers across accounts.

## Decision

Give the Organic server a dedicated, revocable submission credential. Ergon binds it to
one project and team and accepts it only on the bug submission route. Neither a model
nor a client can choose the destination. Ergon renders the ticket from known codes and
keeps the ticket identifier and contents private. It holds new reports for triage.

Require both a current admin grant and an account-level opt-in. Recheck them when a tool
executes because queued work and workers can outlive the setting that made it available.
The tool takes only an operation name and impact. Evidence comes from server-side tool
execution in the same run. Send a closed set of fields instead of scrubbing arbitrary text.
The resulting reproduction steps use synthetic inputs. They are suggestions for verification.

## Consequences

Failures without a safe representation are skipped. A timeout can leave delivery uncertain.
The model sees a negative acknowledgement in that case and cannot poll for the ticket.
The two applications independently validate version 1 of the report. Add a new diagnostic
code and reproduction recipe to Ergon before enabling it in Organic.

See [operations and rollback](../README.md#agent-bug-reports) and
[tool behavior](../../chat-tools.md#report_organic_bug-opt-in-product-feedback).
