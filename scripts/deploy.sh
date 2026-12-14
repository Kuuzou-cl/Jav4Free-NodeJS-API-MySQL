#!/usr/bin/env bash
# Runs on the VPS on every push to main (via .github/workflows/deploy.yml):
# updates /opt/jav4free to origin/main, installs dependencies, applies the schema
# (idempotent: CREATE ... IF NOT EXISTS) and reloads the API with zero downtime.
# Everything is inside main() so bash parses the whole script before git rewrites it.
set -euo pipefail

main() {
  local app_dir=/opt/jav4free
  cd "$app_dir"

  echo "== $(date -Is) deploying"
  git fetch --quiet origin main
  git reset --hard --quiet origin/main
  git log -1 --format='commit %h %s'

  npm ci --omit=dev --no-audit --no-fund --loglevel=error

  if mysql --version | grep -qi mariadb; then
    sed 's/utf8mb4_0900_ai_ci/utf8mb4_unicode_ci/' database/schema.sql | mysql
  else
    mysql < database/schema.sql
  fi

  pm2 startOrReload ecosystem.config.js --update-env
  pm2 save --force >/dev/null

  sleep 2
  local status
  status=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/)
  echo "health check: HTTP $status"
  [ "$status" = "200" ]
}

main "$@"
