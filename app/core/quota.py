"""Daily allowances for the platform's own (non-BYOK) API keys.

The Groq title key and the Tavily search fallback are paid for by the operator,
so a signed-in user, or a pile of throwaway accounts, mustn't be able to run
them up. Each allowance is capped per user and across the whole platform."""

import uuid

from app.core.config import get_settings
from app.core.redis import get_redis

_DAY_S = 86400


async def _take(key: str, limit: int, cost: int) -> bool:
    client = get_redis()
    used = await client.incrby(key, cost)
    if used == cost:
        await client.expire(key, _DAY_S)
    if used > limit:
        await client.decrby(key, cost)
        return False
    return True


async def take_system_allowance(kind: str, user_id: uuid.UUID, per_user_limit: int, cost: int = 1) -> bool:
    """True if `cost` units of `kind` ("title" / "search") may be spent now.
    Fails closed: if the counter store is down, the operator's key stays unused."""
    settings = get_settings()
    try:
        if not await _take(f"quota:{kind}:{user_id}", per_user_limit, cost):
            return False
        if not await _take(f"quota:{kind}:global", settings.system_calls_global_daily, cost):
            await get_redis().decrby(f"quota:{kind}:{user_id}", cost)
            return False
        return True
    except Exception:
        return False
