import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.modules.agents.service import AgentNotFoundError, get_agent
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.memory.schemas import (
    AddMemoryRequest,
    MemoryResponse,
    MemorySettingsResponse,
    MemoryUsageResponse,
    UpdateMemorySettingsRequest,
)
from app.modules.memory.service import (
    MemoryNotFoundError,
    MemoryQuotaError,
    add_memory,
    clear_auto_memories,
    delete_memory,
    get_usage,
    list_memories,
)

router = APIRouter(prefix="/api/v1/memory", tags=["memory"])


def _bucket(bucket) -> dict:
    return {
        "used_chars": bucket.used_chars,
        "cap_chars": bucket.cap_chars,
        "share_pct": bucket.share_pct,
        "fill_pct": bucket.fill_pct,
    }


@router.post("", response_model=MemoryResponse, status_code=status.HTTP_201_CREATED)
async def add_memory_endpoint(
    body: AddMemoryRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if body.agent_id is not None:
        try:
            await get_agent(db, user.id, body.agent_id)
        except AgentNotFoundError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown agent") from exc
    try:
        memory = await add_memory(db, user.id, body.content, agent_id=body.agent_id)
    except MemoryQuotaError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, exc.message) from exc
    await db.commit()
    return memory


@router.get("", response_model=list[MemoryResponse])
async def list_memories_endpoint(
    agent_id: Literal["shared"] | uuid.UUID | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await list_memories(db, user.id, scope=agent_id or "all")


@router.get("/usage", response_model=MemoryUsageResponse)
async def memory_usage_endpoint(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    usage = await get_usage(db, user.id)
    return MemoryUsageResponse(
        budget_chars=usage.budget_chars,
        used_chars=usage.used_chars,
        used_pct=usage.used_pct,
        manual=_bucket(usage.manual),
        auto=_bucket(usage.auto),
    )


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_auto_memories_endpoint(
    source: Literal["auto"] = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await clear_auto_memories(db, user.id)
    await db.commit()


@router.delete("/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_memory_endpoint(
    memory_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await delete_memory(db, user.id, memory_id)
    except MemoryNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Memory not found") from exc
    await db.commit()


@router.get("/settings", response_model=MemorySettingsResponse)
async def get_memory_settings_endpoint(user: User = Depends(get_current_user)):
    return MemorySettingsResponse(enabled=user.memory_enabled)


@router.patch("/settings", response_model=MemorySettingsResponse)
async def update_memory_settings_endpoint(
    body: UpdateMemorySettingsRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user.memory_enabled = body.enabled
    await db.commit()
    return MemorySettingsResponse(enabled=user.memory_enabled)
