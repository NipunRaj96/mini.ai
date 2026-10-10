import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import limiter
from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.skills.models import Skill
from app.modules.skills.schemas import CreateSkillRequest, SkillResponse, UpdateSkillRequest
from app.modules.skills.service import SkillNotFoundError, get_skill, list_skills

router = APIRouter(prefix="/api/v1/skills", tags=["skills"])


async def _owned_skill(db: AsyncSession, user_id: uuid.UUID, skill_id: uuid.UUID) -> Skill:
    try:
        return await get_skill(db, user_id, skill_id)
    except SkillNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Skill not found") from exc


async def _commit_or_409(db: AsyncSession, skill: Skill) -> Skill:
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A skill with that name already exists"
        ) from exc
    await db.commit()
    await db.refresh(skill)
    return skill


@router.post("", response_model=SkillResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("30/minute")
async def create_skill_endpoint(
    request: Request,
    body: CreateSkillRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    skill = Skill(user_id=user.id, **body.model_dump())
    db.add(skill)
    return await _commit_or_409(db, skill)


@router.get("", response_model=list[SkillResponse])
async def list_skills_endpoint(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    return await list_skills(db, user.id)


@router.get("/{skill_id}", response_model=SkillResponse)
async def get_skill_endpoint(
    skill_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await _owned_skill(db, user.id, skill_id)


@router.patch("/{skill_id}", response_model=SkillResponse)
async def update_skill_endpoint(
    skill_id: uuid.UUID,
    body: UpdateSkillRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    skill = await _owned_skill(db, user.id, skill_id)
    for field, value in body.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(skill, field, value)
    return await _commit_or_409(db, skill)


@router.delete("/{skill_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_skill_endpoint(
    skill_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await db.delete(await _owned_skill(db, user.id, skill_id))
    await db.commit()
