import uuid
from datetime import datetime

from pydantic import BaseModel


class PendingActionResponse(BaseModel):
    id: uuid.UUID
    routine_id: uuid.UUID | None
    conversation_id: uuid.UUID | None
    server_id: uuid.UUID
    server_name: str
    tool_name: str
    arguments: dict
    status: str
    result: str | None
    created_at: datetime
    decided_at: datetime | None


class ActivityEvent(BaseModel):
    at: datetime
    kind: str  # "tool" | "approval"
    name: str
    status: str
    conversation_id: uuid.UUID | None
    conversation_title: str | None
