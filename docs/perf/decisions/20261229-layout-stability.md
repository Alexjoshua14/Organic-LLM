# Keep layout stability separate from elapsed time

Accepted on 2026-12-29 for COA-1051. Database rollout requires separate review.

## Context

Organic's existing performance events represent elapsed milliseconds. Cumulative Layout
Shift (CLS) is a unitless score. A stable page can have a score of zero. An unsupported
browser has no observation at all. Mixing these values with timings would invalidate both
the dashboard and the 250 ms budget.

## Decision

[The migration](../../migrations/perf_insights.sql) makes the timing column nullable and adds
a bounded decimal score. Both the application and Postgres enforce exactly one applicable
value per event. Only an initial document can supply a CLS score. The same consent, rate
limit, server-assigned hour, pruning and admin-only reporting rules apply. No attribution
entries, DOM selectors, element text or visit keys are stored.

The existing summary and daily RPCs remain timing-only. A separate service-only function
summarizes scores. The filtered breakdown compares one measurement at a time. The dashboard
uses the [CLS reference](https://web.dev/articles/cls) at p75, grouped by route template and
device. Speed gates continue to use milliseconds.

## Rollout

Apply the migration after the original performance tables. Run both transactions in order. The first
takes a short schema lock and checks new writes. The second [validates existing rows
while allowing writes](https://www.postgresql.org/docs/current/sql-altertable.html).
The script limits lock waits to five seconds and can be retried. No backfill is required. A server capability check permits reporting CLS only when the new column is present
and sharing is enabled. Existing installations can still report timings before the upgrade.

For rollback, revert the application first. Leave the nullable column and constraints in
place so old writers keep working and the preserved event values keep their units. Removing
existing layout samples is a separate data decision.
