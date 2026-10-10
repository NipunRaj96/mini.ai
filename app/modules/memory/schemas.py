import uuid
from datetime import datetime

from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.modules.memory.models import MemorySource


class AddMemoryRequest(BaseModel):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    agent_id: uuid.UUID | None = None


class MemoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    agent_id: uuid.UUID | None
    content: str
    source: MemorySource
    created_at: datetime


class MemoryBucketResponse(BaseModel):
    used_chars: int
    cap_chars: int
    share_pct: int
    fill_pct: int


class MemoryUsageResponse(BaseModel):
    budget_chars: int
    used_chars: int
    used_pct: int
    manual: MemoryBucketResponse
    auto: MemoryBucketResponse


class MemorySettingsResponse(BaseModel):
    enabled: bool


class UpdateMemorySettingsRequest(BaseModel):
    enabled: bool
