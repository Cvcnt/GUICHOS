#!/bin/sh
# Recria um banco de teste local, aplica stub + migrações e roda os testes de regras.
set -e
D=$(cd "$(dirname "$0")/.." && pwd)
DB=${DB:-guinchos_teste}
dropdb --if-exists "$DB" 2>/dev/null || true
for r in anon authenticated service_role supabase_auth_admin; do psql -q -d postgres -c "drop role if exists $r" >/dev/null 2>&1 || true; done
createdb "$DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$D/tests/stub_supabase.sql"
for f in "$D"/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"; done
psql -q -t -A -v ON_ERROR_STOP=1 -d "$DB" -f "$D/tests/regras.sql" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
