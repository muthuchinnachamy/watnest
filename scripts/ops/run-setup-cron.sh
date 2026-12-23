#!/usr/bin/env bash
set -euo pipefail

# Run on the VPS as the `watnest` user. Applies setup-cron.sql against
# the production Supabase database: stores/rotates the Vault
# `cron_secret`, then (re)schedules the 4 pg_cron jobs this VPS deploy
# needs (watnest-broadcast-worker is intentionally skipped — it runs
# via PM2 instead, see deploy/ecosystem.config.js).
#
# Prereqs (see docs/OPS_SETUP.md section 2):
#   - psql from postgresql-client-17 (matches Supabase's Postgres 17)
#   - ~/.watnest-ops.env (chmod 600) with SUPABASE_DB_URL=<session pooler URI>
#   - the app's .env.production already has CRON_SECRET set
#
# Usage: scripts/ops/run-setup-cron.sh
#
# APP_DIR defaults to ~/app (docs/DEPLOY_VPS.md's clone path, also
# deploy/ecosystem.config.js's cwd) — override with
# APP_DIR=/some/other/path if this VPS clones it somewhere else.

APP_DIR="${APP_DIR:-$HOME/app}"
OPS_ENV="$HOME/.watnest-ops.env"
APP_ENV="$APP_DIR/.env.production"
SQL_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/setup-cron.sql"

if [[ ! -f "$OPS_ENV" ]]; then
  echo "Missing $OPS_ENV — see docs/OPS_SETUP.md section 2 step 1." >&2
  exit 1
fi
if [[ ! -f "$APP_ENV" ]]; then
  echo "Missing $APP_ENV — deploy the app first (docs/DEPLOY_VPS.md), or set APP_DIR=<path>." >&2
  exit 1
fi

# shellcheck source=/dev/null
source "$OPS_ENV"

if [[ -z "${SUPABASE_DB_URL:-}" ]]; then
  echo "SUPABASE_DB_URL not set in $OPS_ENV" >&2
  exit 1
fi

CRON_SECRET="$(grep -E '^CRON_SECRET=' "$APP_ENV" | head -1 | cut -d= -f2-)"
if [[ -z "$CRON_SECRET" ]]; then
  echo "CRON_SECRET not set in $APP_ENV" >&2
  exit 1
fi

# -v puts the secret on this process's command line (visible to `ps`
# on this same box for the few seconds psql runs) — a narrower
# exposure than printing it, but not zero. Never add -x / set -x
# below, and never echo "$CRON_SECRET".
set +x
psql "$SUPABASE_DB_URL" -v "cron_secret=$CRON_SECRET" -f "$SQL_FILE"
unset CRON_SECRET

echo
echo "Scheduled jobs:"
psql "$SUPABASE_DB_URL" -c "select jobname, schedule from cron.job order by jobname;"

echo
echo "Last 5 run results:"
psql "$SUPABASE_DB_URL" -c "
  select j.jobname, jrd.status, jrd.start_time
  from cron.job_run_details jrd
  join cron.job j on j.jobid = jrd.jobid
  order by jrd.start_time desc
  limit 5;
"
