import re
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.skills.models import Skill

# A whole whitespace-delimited `/name` word, so URLs and paths like /usr/bin never match;
# trailing sentence punctuation is tolerated ("please /brief.").
_INVOCATION_RE = re.compile(r"/([a-z0-9][a-z0-9-]{0,63})[.,;:!?)]*")


class SkillNotFoundError(Exception):
    pass


async def list_skills(db: AsyncSession, user_id: uuid.UUID) -> list[Skill]:
    rows = await db.scalars(select(Skill).where(Skill.user_id == user_id).order_by(Skill.name))
    return list(rows.all())


async def get_skill(db: AsyncSession, user_id: uuid.UUID, skill_id: uuid.UUID) -> Skill:
    skill = await db.get(Skill, skill_id)
    if skill is None or skill.user_id != user_id:
        raise SkillNotFoundError(skill_id)
    return skill


async def get_skills_by_names(
    db: AsyncSession, user_id: uuid.UUID, names: list[str]
) -> list[Skill]:
    if not names:
        return []
    rows = await db.scalars(
        select(Skill).where(Skill.user_id == user_id, Skill.name.in_(names)).order_by(Skill.name)
    )
    return list(rows.all())


async def get_skills_by_ids(db: AsyncSession, user_id: uuid.UUID, ids: list[str]) -> list[Skill]:
    valid_ids = set()
    for raw in ids:
        try:
            valid_ids.add(uuid.UUID(str(raw)))
        except ValueError:
            continue
    if not valid_ids:
        return []
    rows = await db.scalars(
        select(Skill).where(Skill.user_id == user_id, Skill.id.in_(valid_ids)).order_by(Skill.name)
    )
    return list(rows.all())


def parse_skill_invocations(content: str) -> list[str]:
    names: list[str] = []
    for token in content.split():
        match = _INVOCATION_RE.fullmatch(token)
        if match and match.group(1) not in names:
            names.append(match.group(1))
    return names


def render_skills_block(skills: list[Skill]) -> str:
    if not skills:
        return ""
    sections = "\n\n".join(f"## {skill.name}\n{skill.instructions}" for skill in skills)
    return f"Follow these skill instructions for this reply:\n\n{sections}"


def render_skill_index(skills: list[Skill]) -> str:
    if not skills:
        return ""
    lines = "\n".join(f"- {skill.name}: {skill.description}" for skill in skills)
    return f"Skills you can load with the load_skill tool when one fits the request:\n{lines}"
