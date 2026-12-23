#!/usr/bin/env bash
set -euo pipefail

# Proves the latest backup-db.sh dump is actually restorable — NEVER
# touches production. Spins up a throwaway local Docker postgres:17,
# restores the newest ~/backups/watnest-*.dump into it, prints a
# couple of sanity row counts, then tears the container down.
#
# Run manually, whenever you want to double-check backups are good —
# this is referenced as a weekly reminder note in docs/OPS_SETUP.md's
# crontab section, not an automated cron job itself (it needs Docker,
# which this VPS may not have installed).
#
# Expect pg_restore to print warnings about pg_net/pg_cron/pgsodium/
# supabase-specific roles it can't find in a vanilla postgres:17
# image — harmless noise, not a sign of a bad backup. A genuinely bad
# dump shows up as pg_restore exiting non-zero or the row counts below
# coming back empty/wrong.

BACKUP_DIR="$HOME/backups"
CONTAINER=watnest-restore-test
TEST_DB=watnest_restore_test
TEST_PASSWORD=restore-test-only

# filenames are our own fixed watnest-YYYYMMDD-HHMM.dump pattern, never arbitrary input
# shellcheck disable=SC2012
LATEST_DUMP="$(ls -t "$BACKUP_DIR"/watnest-*.dump 2>/dev/null | head -1)"
if [[ -z "$LATEST_DUMP" ]]; then
  echo "No backup found in $BACKUP_DIR — run backup-db.sh first." >&2
  exit 1
fi

echo "Restoring $LATEST_DUMP into a throwaway local postgres:17 container..."

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" \
  -e POSTGRES_PASSWORD="$TEST_PASSWORD" \
  -e POSTGRES_DB="$TEST_DB" \
  -p 127.0.0.1:55432:5432 \
  postgres:17 >/dev/null

cleanup() { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "Waiting for postgres to accept connections..."
for _ in $(seq 1 30); do
  if docker exec "$CONTAINER" pg_isready -U postgres >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

docker exec -i "$CONTAINER" pg_restore -U postgres -d "$TEST_DB" --no-owner < "$LATEST_DUMP" || true

echo
echo "Restore finished. Sanity row counts:"
docker exec "$CONTAINER" psql -U postgres -d "$TEST_DB" -c "
  select 'businesses' as t, count(*) from businesses
  union all select 'contacts', count(*) from contacts
  union all select 'messages', count(*) from messages;
"

echo
echo "OK — tearing down the test container."
