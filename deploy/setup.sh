#!/usr/bin/env bash
# Run in the server folder, first time and whenever an update adds a secret.
# Makes the keys and passwords; never replaces one that exists and never prints
# one. Losing sealing_private means every user has to enter their mailbox
# password again.
set -euo pipefail
umask 077
mkdir -p secrets data/postgres data/backups; chmod 700 secrets data/postgres data/backups
# Backup programs that honour cache markers (borg --exclude-caches, tar --exclude-caches)
# then skip both. A backup holding the key and the locked passwords together would undo the
# locking, and deleted accounts must not live on in copies we don't control.
for d in secrets data; do printf 'Signature: 8a477f597d28d172789f06886806bc55\n# Not a cache: deliberately kept out of general backups. See README.\n' > "$d/CACHEDIR.TAG"; done
make() { [ -s "secrets/$1" ] || { "${@:2}" > "secrets/$1.new" && mv "secrets/$1.new" "secrets/$1"; }; }
for n in db_owner db_api db_worker db_monitor limit_key hash_key; do make "$n" openssl rand -hex 32; done
make sealing_private openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -quiet
make sealing_public openssl pkey -in secrets/sealing_private -pubout
url() { printf 'postgres://%s:%s@10.77.31.2:5432/mailbridge\n' "$1" "$(cat "secrets/$2")"; }
make db_url_owner url postgres db_owner
make db_url_api url mailbridge_api db_api
make db_url_worker url mailbridge_worker db_worker
make db_url_monitor url mailbridge_monitor db_monitor
[ -e secrets/discord_url ] || : > secrets/discord_url # optional: a Discord webhook address
[ -s secrets/google_client_secret ] || echo "still needed: secrets/google_client_secret (chmod 600)"
echo "VITE_KEY_PIN for netlify.toml: $(openssl pkey -pubin -in secrets/sealing_public -outform DER | openssl dgst -sha256 -binary | base64)"
