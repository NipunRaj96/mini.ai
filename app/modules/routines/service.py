import hashlib
import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.routines.models import Routine
from app.modules.routines.schedule import next_run_after

MAX_ROUTINES_PER_USER = 20


class RoutineNotFoundError(Exception):
    pass


def compute_next_run(routine: Routine, now: datetime) -> datetime | None:
    if not routine.enabled:
        return None
    return next_run_after(routine.schedule, routine.timezone, now)


async def get_routine(db: AsyncSession, user_id: uuid.UUID, routine_id: uuid.UUID) -> Routine:
    routine = await db.get(Routine, routine_id)
    if routine is None or routine.user_id != user_id:
        raise RoutineNotFoundError(routine_id)
    return routine


async def list_routines(db: AsyncSession, user_id: uuid.UUID) -> list[Routine]:
    result = await db.scalars(
        select(Routine).where(Routine.user_id == user_id).order_by(Routine.created_at)
    )
    return list(result.all())


async def count_routines(db: AsyncSession, user_id: uuid.UUID) -> int:
    return await db.scalar(select(func.count(Routine.id)).where(Routine.user_id == user_id))


def hash_webhook_token(token: str) -> str:
    # Only the hash is stored, so a DB leak doesn't hand out working webhook URLs.
    return hashlib.sha256(token.encode()).hexdigest()


async def get_routine_by_token(db: AsyncSession, token: str) -> Routine | None:
    return await db.scalar(select(Routine).where(Routine.webhook_token == hash_webhook_token(token)))
