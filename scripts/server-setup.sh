#!/usr/bin/env bash
# One-time setup of the Jav4Free API on a fresh Ubuntu/Debian VPS (run as root):
#   bash server-setup.sh [data.sql]
# Installs MySQL, Node 22, pm2 and nginx, clones the repo into /opt/jav4free, creates
# .env with fresh secrets, creates the schema, imports data.sql if the DB is empty,
# starts the API behind nginx on port 80 and enables the firewall. Safe to re-run.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

APP=/opt/jav4free
REPO=https://github.com/Kuuzou-cl/Jav4Free-NodeJS-API-MySQL.git
DATA=${1:-}

echo "== packages"
apt-get update -qq
apt-get install -y -qq git curl ca-certificates gnupg nginx ufw openssl >/dev/null
if ! command -v mysqld >/dev/null && ! command -v mariadbd >/dev/null; then
  if apt-cache show mysql-server >/dev/null 2>&1; then
    apt-get install -y -qq mysql-server >/dev/null
  else
    apt-get install -y -qq default-mysql-server >/dev/null
  fi
fi
systemctl enable --now mysql 2>/dev/null || systemctl enable --now mariadb

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
command -v pm2 >/dev/null || npm install -g pm2 --silent

echo "== repository"
if [ ! -d "$APP/.git" ]; then
  git clone --quiet "$REPO" "$APP"
fi
cd "$APP"

echo "== .env"
if [ ! -f .env ]; then
  cat > .env <<ENV
PORT=8080
DB_SOCKET=/var/run/mysqld/mysqld.sock
DB_USER=jav4free
DB_PASSWORD=$(openssl rand -hex 24)
DB_NAME=jav
DB_SSL=false
DB_POOL_SIZE=5
JWT_SECRET=$(openssl rand -hex 48)
PASSWORD_AES_KEY=$(openssl rand -hex 32)
CORS_ORIGIN=*
ENV
  chmod 600 .env
fi
DB_PASS=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-)

echo "== database"
if mysql --version | grep -qi mariadb; then
  sed 's/utf8mb4_0900_ai_ci/utf8mb4_unicode_ci/' database/schema.sql | mysql
else
  mysql < database/schema.sql
fi
for host in localhost 127.0.0.1; do
  mysql -e "CREATE USER IF NOT EXISTS 'jav4free'@'$host' IDENTIFIED BY '$DB_PASS';
            GRANT SELECT, INSERT, UPDATE, DELETE ON jav.* TO 'jav4free'@'$host';"
done
if [ -n "$DATA" ] && [ "$(mysql -N -e 'SELECT COUNT(*) FROM jav.category')" = "0" ]; then
  mysql < "$DATA"
fi
mysql -N -e "SELECT 'categories', COUNT(*) FROM jav.category UNION ALL SELECT 'idols', COUNT(*) FROM jav.idol"

echo "== nginx"
# The website's setup replaces this file with its own (site on /, API on /api/): keep it.
if [ ! -f /etc/nginx/sites-available/jav4free ]; then
cat > /etc/nginx/sites-available/jav4free <<'NGINX'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    client_max_body_size 20m;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
NGINX
fi
ln -sf /etc/nginx/sites-available/jav4free /etc/nginx/sites-enabled/jav4free
rm -f /etc/nginx/sites-enabled/default
nginx -t -q && systemctl reload nginx

echo "== firewall"
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null

echo "== start"
bash scripts/deploy.sh
pm2 startup systemd -u root --hp /root >/dev/null
pm2 save --force >/dev/null
curl -s -o /dev/null -w "via nginx: HTTP %{http_code}\n" http://127.0.0.1/
