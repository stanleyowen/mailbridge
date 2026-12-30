#!/bin/sh
# Once a day: dump the database, restore the dump into a scratch database to
# prove it works, and only then keep it. Dumps older than 7 days are deleted,
# as the privacy policy promises. "/backup.sh now" makes one immediately.
set -eu
export PGHOST=10.77.31.2 PGUSER=postgres PGPASSWORD="$(cat /run/secrets/db_owner)"
one() { psql -qAtX -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }

if [ "${1:-}" = now ]; then
  # Any failing line ends the script. Keep this out of functions and conditions: there, sh ignores "set -e".
  umask 077; new=/backups/.new.dump; rm -f "$new"
  # Left out: old sessions must not come back, and handing back a permission twice could end a newer one.
  # Gmail app passwords open a whole account, so no copy of them is kept. After a restore people enter theirs again.
  pg_dump -Fc -d mailbridge --exclude-table-data=sessions --exclude-table-data=rate_limits --exclude-table-data=pending_revocations --exclude-table-data=gmail_app_credentials -f "$new"
  dropdb --if-exists --force restore_test; createdb restore_test
  pg_restore --exit-on-error -d restore_test "$new"
  versions='SELECT count(*) FROM schema_migrations'; a=$(one mailbridge "$versions"); b=$(one restore_test "$versions")
  [ "$a" -gt 0 ]; [ "$a" -eq "$b" ]
  shards=$(one restore_test 'SELECT count(*) FROM shards'); [ "$shards" -eq 4096 ]
  # Every mailbox came back with its password, and the numbers match what is live, give or take sign-ups meanwhile.
  bare=$(one restore_test 'SELECT count(*) FROM mailboxes m LEFT JOIN mailbox_credentials c ON c.mailbox_id = m.id WHERE c.mailbox_id IS NULL'); [ "$bare" -eq 0 ]
  live=$(one mailbridge 'SELECT count(*) FROM users'); back=$(one restore_test 'SELECT count(*) FROM users')
  gap=$((live - back)); [ "${gap#-}" -le $((live / 20 + 2)) ]
  if [ "$live" -gt 0 ]; then [ "$back" -gt 0 ]; fi
  dropdb --force restore_test
  name="/backups/mailbridge-$(date -u +%Y%m%dT%H%M%SZ).dump"; size=$(stat -c %s "$new"); mv "$new" "$name"
  find /backups -name 'mailbridge-*.dump' -mmin +10080 -delete
  one mailbridge "INSERT INTO backups (bytes) VALUES ($size); DELETE FROM backups WHERE finished_at < now() - interval '30 days'"
  exit 0
fi

trap 'exit 0' TERM INT
while :; do
  # A failed one is tried again in 10 minutes; the monitor speaks up if that goes on.
  if [ -z "$(find /backups -name 'mailbridge-*.dump' -mmin -1430 | head -1)" ]; then
    if /backup.sh now; then echo '{"event":"backup_done"}'; else echo '{"event":"backup_failed"}'; fi
  fi
  sleep 600 & wait $! || true
done
