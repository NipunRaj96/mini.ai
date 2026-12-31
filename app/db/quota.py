"""Tells "the database plan's monthly allowance is used up" apart from other failures,
so visitors see a clear notice instead of a generic error."""

import re

from asyncpg import PostgresError
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError

USAGE_LIMIT_CODE = "usage_limit"
USAGE_LIMIT_MESSAGE = "mini.ai has used up its free hosting for this month."

# Neon refuses the connection with "... has exceeded the compute time quota ..." (or the
# data transfer one); there is no dedicated error code for it.
_LIMIT_RE = re.compile(r"exceeded the .*quota|spending.limit", re.IGNORECASE)


async def _on_database_error(_request: Request, exc: Exception) -> JSONResponse:
    if not _LIMIT_RE.search(str(exc)):
        raise exc
    return JSONResponse({"detail": USAGE_LIMIT_MESSAGE, "code": USAGE_LIMIT_CODE}, status_code=503)


def add_usage_limit_handler(app: FastAPI) -> None:
    # Refused while connecting: asyncpg's own error. Cut off mid-query: SQLAlchemy's wrapper.
    app.add_exception_handler(PostgresError, _on_database_error)
    app.add_exception_handler(DBAPIError, _on_database_error)
