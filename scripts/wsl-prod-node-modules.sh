#!/usr/bin/env bash
set -euo pipefail

export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"
nvm use 20

SRC="/mnt/d/Python_Script/Need2Code"
STAGING="$HOME/need2code-prod-deps"
rm -rf "$STAGING"
mkdir -p "$STAGING"

echo "==> Staging from $SRC to $STAGING"
cp "$SRC/package.json" "$SRC/package-lock.json" "$STAGING/"
cp -a "$SRC/prisma" "$STAGING/prisma"

cd "$STAGING"
echo "==> npm ci --omit=dev --ignore-scripts"
npm ci --omit=dev --ignore-scripts

echo "==> prisma generate"
# Ensure Linux engine binaries for typical Ubuntu/Alibaba Cloud hosts
npx prisma generate

test -f node_modules/next/package.json
test -f node_modules/@prisma/client/package.json
echo "==> OK"
du -sh node_modules
echo "STAGING=$STAGING"
