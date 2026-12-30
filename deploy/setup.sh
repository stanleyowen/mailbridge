#!/usr/bin/env bash
# Run in the server folder, first time and whenever an update adds a secret.
# Makes the keys and passwords; never replaces one that exists and never prints
# one. Losing sealing_private means every user has to enter their mailbox
# password again; without courier_private, their Gmail app password.
set -euo pipefail
umask 077
mkdir -p secrets data/postgres data/backups; chmod 700 secrets data/postgres data/backups
# Backup programs that honour cache markers (borg --exclude-caches, tar --exclude-caches)
# then skip both. A backup holding the key and the locked passwords together would undo the
# locking, and deleted accounts must not live on in copies we don't control.
for d in secrets data; do printf 'Signature: 8a477f597d28d172789f06886806bc55\n# Not a cache: deliberately kept out of general backups. See README.\n' > "$d/CACHEDIR.TAG"; done
make() { [ -s "secrets/$1" ] || { "${@:2}" > "secrets/$1.new" && mv "secrets/$1.new" "secrets/$1"; }; }
for n in db_owner db_api db_worker db_monitor db_courier limit_key hash_key courier_token; do make "$n" openssl rand -hex 32; done
make sealing_private openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -quiet
make sealing_public openssl pkey -in secrets/sealing_private -pubout
# A key of its own, so whoever breaks into the worker still can't open Gmail app passwords.
make courier_private openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -quiet
make courier_public openssl pkey -in secrets/courier_private -pubout
url() { printf 'postgres://%s:%s@10.77.31.2:5432/mailbridge\n' "$1" "$(cat "secrets/$2")"; }
make db_url_owner url postgres db_owner
make db_url_api url mailbridge_api db_api
make db_url_worker url mailbridge_worker db_worker
make db_url_monitor url mailbridge_monitor db_monitor
make db_url_courier url mailbridge_courier db_courier
[ -e secrets/discord_url ] || : > secrets/discord_url # optional: a Discord webhook address
[ -s secrets/google_client_secret ] || echo "still needed: secrets/google_client_secret (chmod 600)"
pin() { openssl pkey -pubin -in "secrets/$1" -outform DER | openssl dgst -sha256 -binary | base64; }
echo "VITE_KEY_PIN for netlify.toml: $(pin sealing_public)"
echo "VITE_COURIER_KEY_PIN for netlify.toml: $(pin courier_public)"
