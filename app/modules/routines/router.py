import json
import secrets
import time
import uuid
from datetime import datetime, timezone

from arq.connections import create_pool
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import limiter
from app.db.session import get_db
from app.modules.agents.models import Agent
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.routines.models import Routine
from app.modules.routines.schedule import validate_schedule
from app.modules.routines.schemas import (
    HOOK_PATH_PREFIX,
    CreateRoutineRequest,
    RoutineResponse,
    UpdateRoutineRequest,
)
from app.modules.routines.service import (
    hash_webhook_token,
    MAX_ROUTINES_PER_USER,
    RoutineNotFoundError,
    compute_next_run,
    count_routines,
    get_routine,
    get_routine_by_token,
    list_routines,
)
from app.worker import WorkerSettings

router = APIRouter(prefix="/api/v1/routines", tags=["routines"])

MAX_WEBHOOK_BYTES = 64 * 1024
_RESCHEDULING_FIELDS = {"schedule", "timezone", "enabled"}


async def _enqueue_run(routine_id: uuid.UUID, payload: str | None = None) -> None:
    # Same pool-per-request trade-off as docs uploads.
    pool = await create_pool(WorkerSettings.redis_settings)
    try:
        # One run per routine per minute: repeated triggers (a leaked webhook URL,
        # an impatient double click) coalesce instead of piling up worker jobs.
        await pool.enqueue_job(
            "run_routine_job",
            str(routine_id),
            payload,
            _job_id=f"routine:{routine_id}:{int(time.time() // 60)}",
        )
    finally:
        await pool.aclose()


async def _owned(db: AsyncSession, user_id: uuid.UUID, routine_id: uuid.UUID) -> Routine:
    try:
        return await get_routine(db, user_id, routine_id)
    except RoutineNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Routine not found") from exc


async def _check_agent(db: AsyncSession, user_id: uuid.UUID, agent_id: uuid.UUID | None) -> None:
    if agent_id is None:
        return
    agent = await db.get(Agent, agent_id)
    if agent is None or agent.user_id != user_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Agent not found")


async def _save(db: AsyncSession, routine: Routine) -> Routine:
    await db.commit()
    await db.refresh(routine)
    return routine


@router.post("/hooks/{token}", status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("10/minute")
async def webhook_endpoint(request: Request, token: str, db: AsyncSession = Depends(get_db)):
    routine = await get_routine_by_token(db, token)
    if routine is None or not routine.enabled:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")

    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_WEBHOOK_BYTES:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "Payload exceeds 64 KB")
    try:
        payload = json.dumps(json.loads(body), indent=2, ensure_ascii=False)
    except ValueError:
        payload = body.decode("utf-8", errors="replace")

    await _enqueue_run(routine.id, payload or None)
    return {"status": "queued"}


@router.post("", response_model=RoutineResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("20/minute")
async def create_routine_endpoint(
    request: Request,
    body: CreateRoutineRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if await count_routines(db, user.id) >= MAX_ROUTINES_PER_USER:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, f"You can have at most {MAX_ROUTINES_PER_USER} routines"
        )
    await _check_agent(db, user.id, body.agent_id)
    routine = Routine(user_id=user.id, **body.model_dump())
    routine.next_run_at = compute_next_run(routine, datetime.now(timezone.utc))
    db.add(routine)
    return await _save(db, routine)


@router.get("", response_model=list[RoutineResponse])
async def list_routines_endpoint(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    return await list_routines(db, user.id)


@router.get("/{routine_id}", response_model=RoutineResponse)
async def get_routine_endpoint(
    routine_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await _owned(db, user.id, routine_id)


@router.patch("/{routine_id}", response_model=RoutineResponse)
async def update_routine_endpoint(
    routine_id: uuid.UUID,
    body: UpdateRoutineRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    routine = await _owned(db, user.id, routine_id)
    updates = {
        k: v
        for k, v in body.model_dump(exclude_unset=True).items()
        if v is not None or k == "agent_id"
    }
    schedule = updates.get("schedule", routine.schedule)
    tz_name = updates.get("timezone", routine.timezone)
    try:
        validate_schedule(schedule, tz_name)
    except ValueError as exc:
        # Only validate_schedule's own messages, never a wrapped third-party error.
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.args[0]) from exc
    await _check_agent(db, user.id, updates.get("agent_id"))

    for field, value in updates.items():
        setattr(routine, field, value)
    if _RESCHEDULING_FIELDS & updates.keys():
        routine.next_run_at = compute_next_run(routine, datetime.now(timezone.utc))
    return await _save(db, routine)


@router.delete("/{routine_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_routine_endpoint(
    routine_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await db.delete(await _owned(db, user.id, routine_id))
    await db.commit()


@router.post("/{routine_id}/webhook", response_model=RoutineResponse)
async def enable_webhook_endpoint(
    routine_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    routine = await _owned(db, user.id, routine_id)
    token = secrets.token_urlsafe(32)
    routine.webhook_token = hash_webhook_token(token)
    response = RoutineResponse.model_validate(await _save(db, routine))
    response.webhook_url_path = f"{HOOK_PATH_PREFIX}{token}"
    return response


@router.delete("/{routine_id}/webhook", status_code=status.HTTP_204_NO_CONTENT)
async def disable_webhook_endpoint(
    routine_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    routine = await _owned(db, user.id, routine_id)
    routine.webhook_token = None
    await db.commit()


@router.post("/{routine_id}/run", status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("10/minute")
async def run_routine_endpoint(
    request: Request,
    routine_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    routine = await _owned(db, user.id, routine_id)
    await _enqueue_run(routine.id)
    return {"status": "queued"}
