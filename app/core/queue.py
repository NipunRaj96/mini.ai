"""One shared connection pool to the job queue (Redis), instead of a new connection
and handshake for every upload, approval and routine run."""

import asyncio
import weakref

from arq.connections import ArqRedis, create_pool

_pools: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, ArqRedis]" = weakref.WeakKeyDictionary()


async def enqueue(function: str, *args, **kwargs):
    from app.worker import WorkerSettings  # the worker module imports every model

    loop = asyncio.get_running_loop()
    pool = _pools.get(loop)
    if pool is None:
        pool = await create_pool(WorkerSettings.redis_settings)
        _pools[loop] = pool
    return await pool.enqueue_job(function, *args, **kwargs)
