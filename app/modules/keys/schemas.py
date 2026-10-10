import uuid
from datetime import datetime

from pydantic import BaseModel

from app.modules.keys.models import Provider


class AddKeyRequest(BaseModel):
    provider: Provider
    # Optional: most people have one key per provider, so naming it is friction.
    label: str = ""
    api_key: str


class UpdateKeyRequest(BaseModel):
    is_active: bool | None = None


class KeyResponse(BaseModel):
    id: uuid.UUID
    provider: Provider
    label: str
    masked_key: str
    is_active: bool
    created_at: datetime


class CheckKeyRequest(BaseModel):
    provider: Provider
    api_key: str


class CheckKeyResponse(BaseModel):
    ok: bool
    model_count: int | None = None
    error: str | None = None
