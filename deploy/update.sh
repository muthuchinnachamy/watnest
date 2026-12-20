#!/usr/bin/env bash
# Deploy an update on the VPS (docs/DEPLOY_VPS.md "Deploy an update").
# Pulls latest main, rebuilds, and zero-downtime-reloads both PM2
# processes (deploy/ecosystem.config.js). Stops on the first failing
# step — a failed build or a failed health check must not leave you
# assuming the deploy succeeded.
#
# Usage (from anywhere; resolves the repo root itself):
#   deploy/update.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> git pull"
git pull

echo "==> npm ci"
npm ci

echo "==> npm run build"
npm run build

echo "==> pm2 reload"
pm2 reload deploy/ecosystem.config.js --update-env

echo "==> health check"
curl -fsS http://127.0.0.1:3100/api/health
echo
echo "==> done"
