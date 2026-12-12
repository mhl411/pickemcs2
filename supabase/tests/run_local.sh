#!/usr/bin/env bash
# Прогон миграций + сидов + сквозного теста на временном локальном Postgres (без Supabase CLI).
# Требуется: postgres 15+ (initdb, pg_ctl, psql в PATH или PG_BIN).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb 2>/dev/null || echo /usr/lib/postgresql/16/bin/initdb)")}"
DATA="$(mktemp -d)"
PORT="${PORT:-54329}"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then
  chown -R postgres "$DATA"
  RUN_AS="sudo -u postgres"
fi

cleanup() { $RUN_AS "$PG_BIN/pg_ctl" -D "$DATA" stop -m fast >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT

$RUN_AS "$PG_BIN/initdb" -D "$DATA" -U postgres -A trust >/dev/null
$RUN_AS "$PG_BIN/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp -c listen_addresses=''" -l "$DATA/log" start >/dev/null

PSQL=("$PG_BIN/psql" -h /tmp -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

"${PSQL[@]}" -f "$ROOT/supabase/tests/local_stubs.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "→ $(basename "$f")"
  "${PSQL[@]}" -f "$f"
done
echo "→ seed.sql"
"${PSQL[@]}" -f "$ROOT/supabase/seed.sql"
echo "→ e2e.sql"
"${PSQL[@]}" -f "$ROOT/supabase/tests/e2e.sql"
