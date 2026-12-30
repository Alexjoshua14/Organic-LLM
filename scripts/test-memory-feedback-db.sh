#!/usr/bin/env bash
# Requires Docker. Uses an isolated container with no network or host mounts.
set -euo pipefail
cd "$(dirname "$0")/.."
feedback_container="organic-feedback-test-$$"
# The same image from two registries. The digest guarantees either one gives identical bytes.
feedback_tag="15.8.1.085@sha256:af083ef64d0408c8f098ee6f5c364a59b26f36fbc0f3a334a62c5c1d57362e9b"
feedback_images=(
  "public.ecr.aws/supabase/postgres:$feedback_tag"
  "docker.io/supabase/postgres:$feedback_tag"
)
feedback_image=""
trap 'docker rm -f "$feedback_container" >/dev/null 2>&1 || true' EXIT
# AWS limits anonymous downloads and often refuses CI runners with "Data limit exceeded".
# Waiting rarely clears that, so try the other registry before retrying.
for attempt in 1 2 3; do
  for candidate in "${feedback_images[@]}"; do
    if docker pull "$candidate"; then
      feedback_image="$candidate"
      break 2
    fi
    echo "Could not pull $candidate (attempt $attempt)" >&2
  done
  if [[ "$attempt" -lt 3 ]]; then sleep $((attempt * 5)); fi
done
if [[ -z "$feedback_image" ]]; then
  echo "Failed to pull the Postgres test image from every registry" >&2
  exit 125
fi
docker run --rm -d --name "$feedback_container" --network none \
  -e POSTGRES_PASSWORD=feedback-local-test -e POSTGRES_DB=feedback_test "$feedback_image" >/dev/null
for attempt in {1..30}; do
  # initdb briefly starts a temporary server; wait for the final PID 1 server.
  if docker exec "$feedback_container" sh -c 'case "$(tr "\0" " " </proc/1/cmdline)" in "/usr/bin/postgres "*) pg_isready -U postgres -d feedback_test ;; *) exit 1 ;; esac' >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec -e PGPASSWORD=feedback-local-test -i "$feedback_container" psql -U supabase_admin -d feedback_test -v ON_ERROR_STOP=1 <<'SQL'
GRANT ALL ON SCHEMA public TO postgres;
SQL
docker exec -i "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE public.profiles(id uuid PRIMARY KEY);
CREATE FUNCTION public.current_profile_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('test.profile_id', true), '')::uuid $$;
INSERT INTO public.profiles VALUES
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');
SQL
docker cp docs/migrations/memory_quality_tables.sql "$feedback_container":/tmp/migration.sql
docker cp docs/migrations/memory_feedback_shared_memory.sql "$feedback_container":/tmp/shared-memory.sql
docker cp tests/sql/memory-feedback.sql "$feedback_container":/tmp/test.sql
docker exec "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 -f /tmp/migration.sql
docker exec "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 -f /tmp/shared-memory.sql
docker exec "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 -f /tmp/test.sql
echo 'Memory feedback database tests passed.'

# Reuse the disposable instance and profile fixture for the performance grants.
# Exercise an upgrade with old rows in place and a retry of the same migration.
for file in docs/migrations/perf_metrics.sql tests/sql/perf-before-insights.sql \
            docs/migrations/perf_insights.sql docs/migrations/perf_insights.sql \
            tests/sql/perf-insights.sql; do
  docker exec -i "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 < "$file"
done
echo 'Performance aggregation and access tests passed.'

# The same isolated instance exercises the memory ledger and private evaluation store.
docker exec -i "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 <<'SQL'
GRANT SELECT ON public.profiles TO service_role;
INSERT INTO public.profiles(id) VALUES
 ('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb');
SQL
for file in docs/migrations/memory_lifecycle.sql docs/migrations/memory_lifecycle.sql \
            docs/migrations/memory_evals.sql docs/migrations/memory_evals.sql \
            tests/sql/memory-lifecycle.sql; do
  docker exec -i "$feedback_container" psql -U postgres -d feedback_test -v ON_ERROR_STOP=1 < "$file"
done
echo 'Memory lifecycle and fictional evaluation database checks passed.'
