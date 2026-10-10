import uuid

from arq import cron
from arq.connections import RedisSettings

from app.core.config import get_settings
from app.db.session import async_session_factory
from app.modules.actions.service import execute_action
from app.modules.docs.embedder import FastEmbedEmbedder
from app.modules.docs.service import ingest_document
from app.modules.routines.runner import run_due_routines, run_routine

# The worker is a separate process from the FastAPI app — it never imports the routers
# that transitively pull in every model module, so SQLAlchemy's mapper never sees
# `users`/`conversations`/etc. and FK resolution fails at flush time. Import every
# model module explicitly, same reason app/db/migrations/env.py does it.
from app.modules.auth import models as _auth_models  # noqa: F401
from app.modules.chat import models as _chat_models  # noqa: F401
from app.modules.docs import models as _docs_models  # noqa: F401
from app.modules.keys import models as _keys_models  # noqa: F401
from app.modules.usage import models as _usage_models  # noqa: F401
from app.modules.actions import models as _actions_models  # noqa: F401
from app.modules.agents import models as _agents_models  # noqa: F401
from app.modules.mcp_servers import models as _mcp_models  # noqa: F401
from app.modules.memory import models as _memory_models  # noqa: F401
from app.modules.routines import models as _routines_models  # noqa: F401
from app.modules.skills import models as _skills_models  # noqa: F401


async def ping(ctx) -> str:
    return "pong"


_embedder: FastEmbedEmbedder | None = None


async def process_document(ctx, document_id: str, raw_bytes: bytes, content_type: str) -> None:
    global _embedder
    if _embedder is None:  # loading the ONNX model takes seconds; do it once per worker
        _embedder = FastEmbedEmbedder()
    async with async_session_factory() as session:
        await ingest_document(session, uuid.UUID(document_id), raw_bytes, content_type, _embedder)


async def run_routine_job(ctx, routine_id: str, payload: str | None = None) -> None:
    async with async_session_factory() as session:
        await run_routine(session, uuid.UUID(routine_id), payload)


async def run_action_job(ctx, action_id: str) -> None:
    async with async_session_factory() as session:
        await execute_action(session, uuid.UUID(action_id))


async def run_due_routines_job(ctx) -> int:
    async def enqueue(routine_id: uuid.UUID) -> None:
        await ctx["redis"].enqueue_job("run_routine_job", str(routine_id))

    # Each due routine becomes its own job so one slow run can't hit the cron job's timeout.
    async with async_session_factory() as session:
        return await run_due_routines(session, run=enqueue)


class WorkerSettings:
    functions = [ping, process_document, run_routine_job, run_action_job]
    cron_jobs = [cron(run_due_routines_job, minute=set(range(60)), run_at_startup=False)]
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    # Routine runs can include multi-round research and tool calls.
    job_timeout = 900
