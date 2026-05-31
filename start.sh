#!/usr/bin/env bash
#
# BandRaven local launcher — run this to start the app reliably.
#   ./start.sh        (then open http://localhost:3000/app.html)
#
# It always runs from the project folder, frees port 3000 if something
# stale is holding it, makes sure the database exists, and starts the
# dev server (which auto-reloads on code changes).

set -e

# 1. Always run from the directory this script lives in (so .env loads)
cd "$(dirname "$0")"

# 2. Make sure the local Postgres database exists
if ! psql -lqt 2>/dev/null | cut -d '|' -f1 | grep -qw bandraven; then
  echo "Creating database 'bandraven'..."
  createdb bandraven
fi

# 3. Free port 3000 if a stale server is still holding it
STALE=$(lsof -tiTCP:3000 -sTCP:LISTEN 2>/dev/null || true)
if [ -n "$STALE" ]; then
  echo "Stopping stale server on port 3000 (pid $STALE)..."
  kill -9 $STALE 2>/dev/null || true
  sleep 1
fi

# 4. Make sure a .env exists
if [ ! -f .env ]; then
  echo "ERROR: .env is missing. Copy .env.example to .env and set DATABASE_URL." >&2
  exit 1
fi

echo ""
echo "Starting BandRaven..."
echo "  → open  http://localhost:3000/app.html"
echo "  → first time? click REGISTER to make an account (the local DB starts empty)"
echo "  → press Ctrl+C here to stop the server"
echo ""

# 5. Start the dev server (foreground, auto-reloads on changes)
exec npm run dev
