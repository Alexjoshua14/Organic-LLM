#!/usr/bin/env bash
# The GitHub connection's database rules against real Postgres and PostgREST, plus two separate
# server processes sharing them. Requires Docker, Bun and installed dependencies. Everything is
# synthetic; the containers use throwaway credentials and only listen on this machine.
set -euo pipefail
cd "$(dirname "$0")/.."
name="organic-github-test-$$"
pg_tag="15.8.1.085@sha256:af083ef64d0408c8f098ee6f5c364a59b26f36fbc0f3a334a62c5c1d57362e9b"
pg_images=("public.ecr.aws/supabase/postgres:$pg_tag" "docker.io/supabase/postgres:$pg_tag")
rest_image="docker.io/postgrest/postgrest:v12.2.12@sha256:5f4ce744539bbba786b4e24dbbd95bdb2a956dcf568c5374995a0ff4a68f5bd2"
password="github-local-test"
jwt_secret="synthetic-jwt-secret-for-this-test-only-0000"

cleanup() {
  docker rm -f "$name-rest" "$name-pg" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

pull() {
  for attempt in 1 2 3; do
    for image in "$@"; do
      if docker pull -q "$image" >/dev/null; then
        echo "$image"
        return 0
      fi
      echo "Could not pull $image (attempt $attempt)" >&2
    done
    sleep $((attempt * 5))
  done
  return 1
}
pull "$rest_image" >/dev/null &
rest_pull=$!
pg_image="$(pull "${pg_images[@]}")"
wait "$rest_pull"

docker network create "$name" >/dev/null
docker run --rm -d --name "$name-pg" --network "$name" \
  -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=github_test "$pg_image" >/dev/null
for _ in {1..60}; do
  # initdb briefly starts a temporary server; wait for the final PID 1 server.
  if docker exec "$name-pg" sh -c 'case "$(tr "\0" " " </proc/1/cmdline)" in "/usr/bin/postgres "*) pg_isready -U postgres -d github_test ;; *) exit 1 ;; esac' >/dev/null 2>&1; then break; fi
  sleep 1
done
export GITHUB_TEST_PG_CONTAINER="$name-pg"
sql() { docker exec -i "$name-pg" psql -q -U postgres -d github_test -v ON_ERROR_STOP=1 "$@"; }

docker exec -e PGPASSWORD="$password" -i "$name-pg" \
  psql -q -U supabase_admin -d github_test -v ON_ERROR_STOP=1 <<SQL
GRANT ALL ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER ROLE authenticator WITH LOGIN PASSWORD '$password';
SQL
sql <<'SQL'
CREATE TABLE public.profiles(id uuid PRIMARY KEY);
INSERT INTO public.profiles VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
SQL

echo '== Migration: upgrade over the first version, rerun, grants =='
sql < docs/migrations/github_connections.sql
sql < tests/sql/github-app-connections.first-version.sql
sql < tests/sql/github-connections-seed.sql
sql < docs/migrations/github_app_connections.sql
# What differed in the version before this one: no `unlinks`, and a shorter sign-in function.
sql <<'SQL'
ALTER TABLE public.github_connection_guards DROP COLUMN unlinks;
CREATE FUNCTION public.github_commit_sign_in(
  uuid, bigint, bigint, uuid, bigint, text, text, jsonb, boolean) RETURNS jsonb LANGUAGE sql AS 'SELECT NULL::jsonb';
SQL
sql < docs/migrations/github_app_connections.sql
sql < docs/migrations/github_app_connections.sql
sql < tests/sql/github-connections-check.sql

echo '== Rollback, as documented, then the migration again =='
sql <<'SQL'
INSERT INTO public.github_connections (owner_id, ciphertext, created_at) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'enc:' || repeat('x', 40), now() - interval '15 days'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'enc:' || repeat('y', 40), now());
SQL
sed -n '/^-- BEGIN;$/,$s/^-- //p' docs/migrations/github_app_connections.sql | sql
sql <<'SQL'
DO $$ BEGIN
  ASSERT (SELECT array_agg(owner_id::text) = ARRAY['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']
          FROM public.github_connections), 'only the unexpired legacy token should be left';
  ASSERT (SELECT count(*) = 2 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'github_connections'), 'columns left behind';
  ASSERT (SELECT count(*) = 0 FROM pg_proc
          WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'github\_%'), 'functions left behind';
END $$;
SQL
sql < docs/migrations/github_app_connections.sql
sql -c 'DELETE FROM public.github_connections'

docker run --rm -d --name "$name-rest" --network "$name" -p 127.0.0.1::3000 \
  -e PGRST_DB_URI="postgres://authenticator:$password@$name-pg:5432/github_test" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_DB_POOL=20 \
  -e PGRST_JWT_SECRET="$jwt_secret" "$rest_image" >/dev/null
port="$(docker port "$name-rest" 3000/tcp | head -1 | sed 's/.*://')"

b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
jwt_for() {
  local body
  body="$(printf '{"alg":"HS256","typ":"JWT"}' | b64).$(printf '{"role":"%s"}' "$1" | b64)"
  echo "$body.$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$jwt_secret" -binary | b64)"
}
export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:$port"
export SUPABASE_SERVICE_ROLE_KEY="$(jwt_for service_role)"
export GITHUB_TEST_USER_JWT="$(jwt_for authenticated)"
export ORGANIC_LLM_ROOT_SECRET="synthetic-root-secret"
for _ in {1..60}; do
  if curl -fsS -o /dev/null -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
    "$NEXT_PUBLIC_SUPABASE_URL/github_connection_guards?limit=1" 2>/dev/null; then break; fi
  sleep 1
done

echo '== Store rules, lifecycle and two servers =='
bun --no-env-file test --preload ./tests/db/preload.ts --timeout 30000 ./tests/db

echo '== Each database guard removed in turn: the suite must notice =='
bun --no-env-file tests/db/mutants.ts
echo 'GitHub connection database tests passed.'
