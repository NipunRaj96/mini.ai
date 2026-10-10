import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

SKILL_NAME_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")


def _check_name(name: str | None) -> str | None:
    if name is not None and not SKILL_NAME_RE.fullmatch(name):
        raise ValueError(
            "name must be 1-64 lowercase letters, digits or hyphens, "
            "starting with a letter or digit (it's what you type after /)"
        )
    return name


class CreateSkillRequest(BaseModel):
    name: str
    description: str = Field(min_length=1, max_length=300)
    instructions: str = Field(min_length=1, max_length=20000)

    _validate_name = field_validator("name")(_check_name)


class UpdateSkillRequest(BaseModel):
    name: str | None = None
    description: str | None = Field(default=None, min_length=1, max_length=300)
    instructions: str | None = Field(default=None, min_length=1, max_length=20000)

    _validate_name = field_validator("name")(_check_name)


class SkillResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str
    instructions: str
    created_at: datetime
    updated_at: datetime
