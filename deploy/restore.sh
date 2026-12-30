#!/usr/bin/env bash
# ./restore.sh data/backups/mailbridge-….dump
# Replaces the live database with a backup. The current one is kept as
# mailbridge_before_restore. Works on a new server too, once setup.sh has run,
# the original secrets/ is in place and the containers have started.
# Gmail app passwords are not in backups: their owners are asked to enter them again.
# People who deleted their account after the backup come back: delete them again.
set -euo pipefail
cd "$(dirname "$0")"; dump="$(basename "${1:?which backup?}")"; [ -f "data/backups/$dump" ] || { echo "not in data/backups: $dump"; exit 1; }
dc() { docker compose "$@"; } # leaves the tunnel alone
pg() { dc exec -T backup sh -c 'export PGHOST=10.77.31.2 PGUSER=postgres PGPASSWORD="$(cat /run/secrets/db_owner)"; '"$1" </dev/null; }
pg "dropdb --if-exists --force restoring && createdb restoring && pg_restore --exit-on-error -d restoring /backups/$dump"
dc stop api worker courier monitor
pg 'dropdb --if-exists --force mailbridge_before_restore; psql -qX -v ON_ERROR_STOP=1 -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('"'mailbridge','restoring'"')" -c "ALTER DATABASE mailbridge RENAME TO mailbridge_before_restore" -c "ALTER DATABASE restoring RENAME TO mailbridge" >/dev/null'
dc restart admin; dc up -d --wait
echo "restored $dump. Check it, then remove the old copy: DROP DATABASE mailbridge_before_restore"
