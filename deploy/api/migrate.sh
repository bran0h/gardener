#!/bin/sh
# Applies new files from supabase/migrations to the self-hosted Supabase, in
# order, each in one transaction together with its row in
# public.gardener_schema_migrations. Runs as root on 169.58.223.190, called by
# deploy.sh before the API is built, so a failing migration stops the deploy.
#
#   sh /opt/gardener/src/deploy/api/migrate.sh
#
# Files are applied as `postgres` (so it owns what they create), except those
# whose first line says "Run as supabase_admin" (storage policies).
set -eu

SRC=${SRC:-/opt/gardener/src}
DIR="$SRC/supabase/migrations"
# Everything up to this one was applied by hand before this script existed.
BASELINE=20261130010000_gardener_app_invites.sql

psql() {
  docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -X "$@"
}
ask() {
  psql -tA -c "$1" </dev/null
}

fresh=$(ask "select to_regclass('public.gardener_schema_migrations') is null")
psql <<'SQL'
set role postgres;
create table if not exists public.gardener_schema_migrations (
  name        text primary key,
  applied_at  timestamptz not null default now()
);
alter table public.gardener_schema_migrations enable row level security;
revoke all on public.gardener_schema_migrations from public, anon, authenticated;
SQL

if [ "$fresh" = "t" ]; then
  echo "Recording migrations applied by hand (up to $BASELINE)"
  for f in $(ls "$DIR" | grep '\.sql$' | sort); do
    # Past the baseline: done (plain sh has no string "<", so let sort decide).
    [ "$f" != "$BASELINE" ] && [ "$(printf '%s\n%s\n' "$f" "$BASELINE" | sort | tail -n 1)" = "$f" ] && break
    # The chat migrations may not have been run by hand; leave them to the loop if not.
    case "$f" in
      20261129000000_gardener_chats.sql)
        [ "$(ask "select to_regclass('public.gardener_chats') is not null")" = "t" ] || continue ;;
      20261129000001_gardener_chats_storage.sql)
        [ "$(ask "select exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'gardener photos: read' and qual like '%gardener_chat_messages%')")" = "t" ] || continue ;;
    esac
    ask "insert into public.gardener_schema_migrations (name) values ('$f') on conflict do nothing" >/dev/null
  done
fi

applied=$(ask "select name from public.gardener_schema_migrations")
count=0
for f in $(ls "$DIR" | grep '\.sql$' | sort); do
  echo "$f" | grep -Eq '^[0-9A-Za-z_.-]+$' || { echo "Odd migration file name: $f" >&2; exit 1; }
  echo "$applied" | grep -qx "$f" && continue

  echo "Applying $f"
  if head -n 1 "$DIR/$f" | grep -q 'Run as supabase_admin'; then
    prefix=""
  else
    prefix="set role postgres;"
  fi
  {
    echo "$prefix"
    cat "$DIR/$f"
    echo
    echo "reset role;"
    echo "insert into public.gardener_schema_migrations (name) values ('$f');"
  } | psql -1
  count=$((count + 1))
done

echo "Migrations: $count applied"
