#!/usr/bin/env bash
# Daily copy of the jav database (pm2, see ecosystem.config.js). Runs as root, which MySQL
# lets in through the socket. The copies hold user data: only root can read them.
#   BACKUP_DIR   folder of the copies (default /var/backups/jav4free)
#   BACKUP_DAYS  days that they are kept (default 30)
set -euo pipefail
umask 077

main() {
  local dir=${BACKUP_DIR:-/var/backups/jav4free}
  local days=${BACKUP_DAYS:-30}
  local file tables
  file="$dir/jav-$(date -u +%Y%m%d-%H%M%S).sql.gz"

  mkdir -p "$dir"
  chmod 700 "$dir"
  # Left only by a copy that was cut off; one that fails removes its own.
  find "$dir" -maxdepth 1 -name 'jav-*.sql.gz.part' -mmin +60 -delete
  trap "rm -f '$file.part'" EXIT

  # One consistent snapshot, without locking the site.
  mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF --hex-blob \
    --triggers --routines --events --default-character-set=utf8mb4 jav | gzip -9 > "$file.part"

  # mysqldump writes this line only when it gets to the end.
  if ! gzip -dc "$file.part" | tail -n 1 | grep -q '^-- Dump completed'; then
    echo "$(date -Is) backup: FAILED, the copy is not complete" >&2
    return 1
  fi
  tables=$(gzip -dc "$file.part" | grep -c '^CREATE TABLE')
  mv "$file.part" "$file"

  # Only after a good copy, so a fault never leaves the folder empty.
  find "$dir" -maxdepth 1 -name 'jav-*.sql.gz' -mtime "+$days" -delete
  echo "$(date -Is) backup: $file, $tables tables, $(stat -c %s "$file") bytes, $(find "$dir" -maxdepth 1 -name 'jav-*.sql.gz' | wc -l) kept"
}

main "$@"
