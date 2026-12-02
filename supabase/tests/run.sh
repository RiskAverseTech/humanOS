#!/usr/bin/env bash
# Apply every migration to a throwaway PostgreSQL cluster and run the access
# tests. Needs initdb, pg_ctl and psql (PostgreSQL 15+) on PATH. Touches
# nothing outside a temporary directory, which it removes on exit.
#
#   supabase/tests/run.sh
#
# This checks that the SQL applies in order and that the row-level-security
# tests pass. It is not a substitute for rehearsing on a real Supabase project.
set -euo pipefail
# macOS: PostgreSQL refuses to start without a valid locale.
export LC_ALL="${LC_ALL:-C}"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'pg_ctl -D "$work/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

initdb -D "$work/data" -U postgres --auth=trust --locale=C --encoding=UTF8 >/dev/null
pg_ctl -D "$work/data" -o "-c listen_addresses='' -k $work" -l "$work/log" -w start >/dev/null
run() { PGOPTIONS="-c client_min_messages=warning" psql -h "$work" -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

run -f "$here/fixture.sql"
count=0
for migration in "$here"/../migrations/*.sql; do
  run -f "$migration" >/dev/null || { echo "FAILED applying $(basename "$migration")"; exit 1; }
  count=$((count + 1))
done
echo "applied $count migrations"

for test in "$here"/*.sql; do
  [ "$(basename "$test")" = "fixture.sql" ] && continue
  run -f "$test" >/dev/null || { echo "FAILED $(basename "$test")"; exit 1; }
  echo "passed $(basename "$test")"
done
