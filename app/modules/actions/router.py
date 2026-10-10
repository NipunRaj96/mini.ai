import uuid
from typing import Literal

from arq.connections import create_pool
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import limiter
from app.db.session import get_db
from app.modules.actions.schemas import ActivityEvent, PendingActionResponse
from app.modules.actions.service import decide, list_actions, recent_activity
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User

router = APIRouter(prefix="/api/v1/actions", tags=["actions"])
activity_router = APIRouter(prefix="/api/v1/activity", tags=["activity"])

ActionStatus = Literal["pending", "running", "done", "failed", "denied", "expired"]


async def _enqueue_action(action_id: uuid.UUID) -> None:
    from app.worker import WorkerSettings  # the worker module imports every model

    pool = await create_pool(WorkerSettings.redis_settings)
    try:
        await pool.enqueue_job("run_action_job", str(action_id))
    finally:
        await pool.aclose()


@router.get("", response_model=list[PendingActionResponse])
async def list_actions_endpoint(
    status_filter: ActionStatus | None = Query(None, alias="status"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    actions = await list_actions(db, user.id, status_filter)
    await db.commit()  # persists any expirations
    return actions


@router.post("/{action_id}/approve", status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("30/minute")
async def approve_action_endpoint(
    request: Request,
    action_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not await decide(db, user.id, action_id, approve=True):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No pending action with this id")
    await db.commit()
    await _enqueue_action(action_id)
    return {"status": "running"}


@router.post("/{action_id}/deny", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("30/minute")
async def deny_action_endpoint(
    request: Request,
    action_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not await decide(db, user.id, action_id, approve=False):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No pending action with this id")
    await db.commit()


@activity_router.get("", response_model=list[ActivityEvent])
async def activity_endpoint(
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    events = await recent_activity(db, user.id, limit)
    await db.commit()
    return events
