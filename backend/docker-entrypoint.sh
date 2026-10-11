#!/bin/sh
# Waits for the database, applies migrations (API container) and optionally seeds demo data.
set -e

python - <<'PY'
import os, sys, time
from sqlalchemy import create_engine, text
url = os.environ.get("DATABASE_URL", "")
if url.startswith("sqlite"):
    sys.exit(0)
engine = create_engine(url, pool_pre_ping=True)
for attempt in range(60):
    try:
        with engine.connect() as c:
            c.execute(text("SELECT 1"))
        sys.exit(0)
    except Exception as exc:  # database still starting
        print(f"waiting for database ({attempt + 1}/60): {exc.__class__.__name__}", flush=True)
        time.sleep(2)
sys.exit("database not reachable")
PY

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  alembic upgrade head
fi

if [ "${SEED_DEMO:-false}" = "true" ]; then
  python -m app.seed --history "${SEED_HISTORY_DAYS:-7}" ${SEED_LIVE:+--live} || echo "seed skipped/failed (continuing)"
fi

exec "$@"
