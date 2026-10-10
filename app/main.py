import asyncio
import logging
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.db.session import async_session_factory
from app.modules.actions.router import activity_router
from app.modules.actions.router import router as actions_router
from app.modules.agents.router import router as agents_router
from app.modules.auth.router import router as auth_router
from app.modules.chat.router import router as chat_router
from app.modules.docs.router import router as docs_router
from app.modules.keys.router import router as keys_router
from app.modules.mcp_servers.router import router as mcp_servers_router
from app.modules.memory.router import router as memory_router
from app.modules.providers.router import router as providers_router
from app.modules.routines.router import router as routines_router
from app.modules.skills.router import router as skills_router
from app.modules.usage.router import router as usage_router

class _RedactWebhookTokens(logging.Filter):
    """Access logs would otherwise record working webhook URLs."""

    _pattern = re.compile(r"(/api/v1/routines/hooks/)[^\s\"?]+")

    def filter(self, record: logging.LogRecord) -> bool:
        if record.args:
            record.args = tuple(
                self._pattern.sub(r"\1<redacted>", a) if isinstance(a, str) else a for a in record.args
            )
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactWebhookTokens())

@asynccontextmanager
async def lifespan(_app: FastAPI):
    worker = task = None
    if get_settings().run_worker_in_api:
        # Imported here: the worker module pulls in every model and job.
        from arq.worker import create_worker

        from app.worker import WorkerSettings

        worker = create_worker(WorkerSettings, handle_signals=False)
        task = asyncio.create_task(worker.async_run())
    try:
        yield
    finally:
        if worker is not None:
            await worker.close()
            await asyncio.gather(task, return_exceptions=True)


_docs_on = get_settings().api_docs_enabled
app = FastAPI(
    lifespan=lifespan,
    title="mini.ai",
    docs_url="/docs" if _docs_on else None,
    redoc_url="/redoc" if _docs_on else None,
    openapi_url="/openapi.json" if _docs_on else None,
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)
app.include_router(actions_router)
app.include_router(activity_router)
app.include_router(agents_router)
app.include_router(keys_router)
app.include_router(mcp_servers_router)
app.include_router(providers_router)
app.include_router(chat_router)
app.include_router(docs_router)
app.include_router(usage_router)
app.include_router(memory_router)
app.include_router(skills_router)
app.include_router(routines_router)


# HEAD too: uptime monitors probe with HEAD by default.
@app.api_route("/health", methods=["GET", "HEAD"])
async def health() -> dict[str, str]:
    # Touch the database so a monitor's ping also keeps a sleeping free-tier
    # database warm. Best effort: a slow wake-up must not fail the health check.
    try:
        async with async_session_factory() as session:
            await asyncio.wait_for(session.execute(text("SELECT 1")), timeout=3)
    except Exception:
        pass
    return {"status": "ok"}
