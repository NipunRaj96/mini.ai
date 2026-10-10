#!/bin/sh
# Container entrypoint: bring the database schema up to date, then serve.
# --proxy-headers lets rate limits see each visitor's real IP behind the host's proxy.
set -e
alembic upgrade head
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" \
  --proxy-headers --forwarded-allow-ips="*"
