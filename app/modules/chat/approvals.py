"""Human approval for sensitive tool calls, coordinated through Redis so the
request that streams the answer and the request that clicks Approve can land
on different worker processes."""

import uuid

from app.core.redis import get_redis

APPROVAL_TIMEOUT_S = 300
# Each open approval holds a streaming request open; bound them per user.
MAX_OPEN_PER_USER = 5

def _pending_key(user_id: uuid.UUID, approval_id: str) -> str:
    return f"approval:pending:{user_id}:{approval_id}"


def _decision_key(user_id: uuid.UUID, approval_id: str) -> str:
    return f"approval:decision:{user_id}:{approval_id}"


def _open_count_key(user_id: uuid.UUID) -> str:
    return f"approval:open:{user_id}"


async def open_approval(user_id: uuid.UUID, approval_id: str) -> bool:
    """False when the user already has too many approvals waiting."""
    client = get_redis()
    count_key = _open_count_key(user_id)
    if await client.incr(count_key) > MAX_OPEN_PER_USER:
        await client.decr(count_key)
        return False
    await client.expire(count_key, APPROVAL_TIMEOUT_S + 60)
    # Must exist before the client hears about the approval, or a fast click 404s.
    await client.set(_pending_key(user_id, approval_id), 1, ex=APPROVAL_TIMEOUT_S + 60)
    return True


async def wait_for_decision(
    user_id: uuid.UUID, approval_id: str, timeout_s: int = APPROVAL_TIMEOUT_S
) -> bool:
    """True only on an explicit approval. Timeout or deny both mean no."""
    client = get_redis()
    try:
        result = await client.blpop([_decision_key(user_id, approval_id)], timeout=timeout_s)
    finally:
        await client.delete(_pending_key(user_id, approval_id), _decision_key(user_id, approval_id))
        if await client.decr(_open_count_key(user_id)) < 0:
            await client.delete(_open_count_key(user_id))
    return result is not None and result[1] == b"1"


async def submit_decision(user_id: uuid.UUID, approval_id: str, approved: bool) -> bool:
    """False when there is no pending approval with this id for this user
    (unknown, already decided, expired, or someone else's)."""
    client = get_redis()
    # DEL is the atomic claim: a double click or a replay finds nothing to delete.
    if not await client.delete(_pending_key(user_id, approval_id)):
        return False
    decision_key = _decision_key(user_id, approval_id)
    await client.rpush(decision_key, "1" if approved else "0")
    await client.expire(decision_key, 60)
    return True
