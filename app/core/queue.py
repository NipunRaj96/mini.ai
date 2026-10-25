"""One shared connection pool to the job queue (Redis), instead of a new connection
and handshake for every upload, approval and routine run."""

import asyncio
import weakref

from arq.connections import ArqRedis, create_pool

_pools: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, ArqRedis]" = weakref.WeakKeyDictionary()


# When the next routine is due (unix seconds), so the per-minute check can skip the
# database while nothing is due and let a scale-to-zero database sleep.
NEXT_ROUTINE_KEY = "routines:next_due"


async def _pool() -> ArqRedis:
    from app.worker import WorkerSettings  # the worker module imports every model

    loop = asyncio.get_running_loop()
    pool = _pools.get(loop)
    if pool is None:
        pool = await create_pool(WorkerSettings.redis_settings)
        _pools[loop] = pool
    return pool


async def enqueue(function: str, *args, **kwargs):
    return await (await _pool()).enqueue_job(function, *args, **kwargs)


async def routines_changed() -> None:
    """A schedule was added or changed: the next check reads the database again."""
    await (await _pool()).delete(NEXT_ROUTINE_KEY)
