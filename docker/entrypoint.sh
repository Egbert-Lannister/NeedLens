#!/bin/sh
set -eu

# Persist SQLite on the mounted volume (Railway/Render volume → /data)
if [ -z "${DATABASE_URL:-}" ] || [ "$DATABASE_URL" = "file:./dev.db" ]; then
  export DATABASE_URL="file:/data/prod.db"
fi

echo "[entrypoint] DATABASE_URL=${DATABASE_URL}"
echo "[entrypoint] Applying Prisma schema..."
npx prisma db push --skip-generate

echo "[entrypoint] Starting Need2Code..."
exec npx next start -H 0.0.0.0 -p "${PORT:-3000}"
