#!/usr/bin/env bash
# Run once in the server folder. Makes the keys and passwords; never replaces
# one that exists and never prints one. Losing sealing_private means every user
# has to enter their mailbox password again.
set -euo pipefail
umask 077
mkdir -p secrets data/postgres; chmod 700 secrets data/postgres
make() { [ -s "secrets/$1" ] || { "${@:2}" > "secrets/$1.new" && mv "secrets/$1.new" "secrets/$1"; }; }
for n in db_owner db_api db_worker limit_key hash_key; do make "$n" openssl rand -hex 32; done
make sealing_private openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -quiet
make sealing_public openssl pkey -in secrets/sealing_private -pubout
url() { printf 'postgres://%s:%s@10.77.31.2:5432/mailbridge\n' "$1" "$(cat "secrets/$2")"; }
make db_url_owner url postgres db_owner
make db_url_api url mailbridge_api db_api
make db_url_worker url mailbridge_worker db_worker
[ -s secrets/google_client_secret ] || echo "still needed: secrets/google_client_secret (chmod 600)"
echo "VITE_KEY_PIN for netlify.toml: $(openssl pkey -pubin -in secrets/sealing_public -outform DER | openssl dgst -sha256 -binary | base64)"
