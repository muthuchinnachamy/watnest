#!/usr/bin/env bash
set -euo pipefail

# Local + public liveness check for watnest-app, meant to run every 5
# min via cron as the `watnest` user (see "Crontab for watnest" in
# docs/OPS_SETUP.md). This is a backstop between UptimeRobot's 5-min
# external check and PM2's own autorestart (which only fires on a
# process crash, not one that's up but hanging or erroring) — on two
# failed checks in a row it restarts watnest-app once and logs it.

LOCAL_URL="http://127.0.0.1:3100/api/health"
PUBLIC_URL="https://watnest.homebutton.tech/api/health"
LOG="$HOME/logs/health.log"
mkdir -p "$(dirname "$LOG")"

# pm2 lives under nvm, not on cron's minimal PATH.
export NVM_DIR="$HOME/.nvm"
# shellcheck source=/dev/null
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

ts() { date -u +"%Y-%m-%dT%H:%M:%SZ"; }
ok() { curl -fsS -m 10 "$1" >/dev/null 2>&1; }

if ok "$LOCAL_URL" && ok "$PUBLIC_URL"; then
  exit 0
fi

LOCAL_STATE=$(ok "$LOCAL_URL" && echo ok || echo down)
PUBLIC_STATE=$(ok "$PUBLIC_URL" && echo ok || echo down)
echo "$(ts) FAIL local=$LOCAL_STATE public=$PUBLIC_STATE — restarting watnest-app" >> "$LOG"
pm2 restart watnest-app >> "$LOG" 2>&1 || echo "$(ts) pm2 restart itself failed" >> "$LOG"
