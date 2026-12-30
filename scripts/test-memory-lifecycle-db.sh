#!/usr/bin/env bash
# Use the installed Postgres image in standalone mode. No server, network, host
# mounts or credentials. The entire disposable cluster is destroyed on exit.
set -euo pipefail
cd "$(dirname "$0")/.."
read_test_sql() {
  # postgres --single -j reads a command up to a semicolon followed by a blank line.
  # Keep each file together, including dollar-quoted procedures and their comments.
  sed '/^[[:space:]]*$/d' "$1"
  printf '\n\n'
}

output=$(mktemp)
trap 'rm -f "$output"' EXIT
{
  cat <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create table public.profiles(id uuid primary key);
grant select on public.profiles to service_role;
insert into public.profiles values ('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb');

SQL
  read_test_sql docs/migrations/memory_lifecycle.sql
  read_test_sql docs/migrations/memory_lifecycle.sql
  read_test_sql docs/migrations/memory_evals.sql
  read_test_sql docs/migrations/memory_evals.sql
  read_test_sql tests/sql/memory-lifecycle.sql
} | docker run --rm -i --pull never --network none --user postgres --entrypoint sh postgres:17 -ec '
  data=$(mktemp -d)
  bin=/usr/lib/postgresql/17/bin
  "$bin/initdb" -D "$data" -A trust --locale=C >/dev/null
  exec "$bin/postgres" --single -D "$data" -j postgres
' >"$output" 2>&1 || { cat "$output"; exit 1; }
# Standalone Postgres can return zero after an SQL exception.
if grep -Eq 'ERROR:|FATAL:|PANIC:' "$output" || ! grep -q 'memory checks passed' "$output"; then
  cat "$output"
  exit 1
fi
echo 'Memory lifecycle and fictional evaluation database checks passed.'
