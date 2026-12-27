#!/usr/bin/env bash
# Copies the files the server gets into a folder, for trying the containers
# elsewhere. Keep in step with paths= in the server's auto-deploy list (README.md).
set -euo pipefail
cd "$(dirname "$0")/.."; out="$1"; mkdir -p "$out/apps"
git archive HEAD package.json package-lock.json .npmrc tsconfig.json packages apps .dockerignore | tar -x -C "$out"
cp -R deploy/Dockerfile deploy/docker-compose.yml deploy/guard deploy/backup deploy/setup.sh deploy/restore.sh deploy/.env.example "$out/"
