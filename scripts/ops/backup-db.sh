#!/usr/bin/env bash
set -euo pipefail

# Daily DB backup — pg_dump custom format (--no-owner), plus a
# gzipped schema-only .sql for a quick human-readable diff of schema
# drift. 14-day local retention. Run as the `watnest` user (see
# "Crontab for watnest" in docs/OPS_SETUP.md).
#
# This is defense-in-depth alongside Supabase's own Pro-plan daily
# backups (Dashboard -> Database -> Backups), not a replacement for
# them — a second, independent copy outside Supabase's own
# infrastructure.
#
# The -Fc dump is NOT also gzipped — pg_dump's custom format is
# already compressed internally, so gzip would only add CPU time for
# a few percent at best. Restore it with `restore-test.sh` or
# `pg_restore`, never `psql < file`.

OPS_ENV="$HOME/.watnest-ops.env"
BACKUP_DIR="$HOME/backups"
LOG="$HOME/logs/backup.log"
RETENTION_DAYS=14

mkdir -p "$BACKUP_DIR" "$(dirname "$LOG")"

if [[ ! -f "$OPS_ENV" ]]; then
  echo "Missing $OPS_ENV — see docs/OPS_SETUP.md section 2 step 1." >&2
  exit 1
fi
# shellcheck source=/dev/null
source "$OPS_ENV"
if [[ -z "${SUPABASE_DB_URL:-}" ]]; then
  echo "SUPABASE_DB_URL not set in $OPS_ENV" >&2
  exit 1
fi

ts() { date -u +"%Y-%m-%dT%H:%M:%SZ"; }
trap 'echo "$(ts) FAILED (see stderr above)" >> "$LOG"' ERR

STAMP="$(date +%Y%m%d-%H%M)"
DUMP="$BACKUP_DIR/watnest-$STAMP.dump"
SCHEMA="$BACKUP_DIR/watnest-schema-$STAMP.sql"

START=$(date +%s)
pg_dump "$SUPABASE_DB_URL" -Fc --no-owner -f "$DUMP"
pg_dump "$SUPABASE_DB_URL" --schema-only --no-owner -f "$SCHEMA"
gzip -f "$SCHEMA"
END=$(date +%s)

DUMP_SIZE=$(du -h "$DUMP" | cut -f1)
echo "$(ts) OK dump=$DUMP size=$DUMP_SIZE duration=$((END - START))s" >> "$LOG"

find "$BACKUP_DIR" -name 'watnest-*.dump' -mtime +"$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -name 'watnest-schema-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
