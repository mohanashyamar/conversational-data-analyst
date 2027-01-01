#!/bin/sh
set -eu

DB_PATH="${DATABASE_PATH:-/data/banking.db}"
export DATABASE_PATH="$DB_PATH"
mkdir -p "$(dirname "$DB_PATH")"

if [ ! -s "$DB_PATH" ]; then
  echo "Seeding SQLite database at $DB_PATH"
  node dist/db/seed.js
fi

exec node dist/index.js
