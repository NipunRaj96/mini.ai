import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.modules.keys.models import Provider
from app.modules.routines.schedule import validate_schedule

HOOK_PATH_PREFIX = "/api/v1/routines/hooks/"


def _chat_provider(provider: Provider | None) -> Provider | None:
    if provider == Provider.TAVILY:
        raise ValueError("tavily is a search provider, not a chat model provider")
    return provider


class CreateRoutineRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    prompt: str = Field(min_length=1, max_length=20000)
    agent_id: uuid.UUID | None = None
    provider: Provider
    model: str = Field(min_length=1, max_length=200)
    use_web_search: bool = False
    use_docs: bool = False
    schedule: dict
    timezone: str = "UTC"
    enabled: bool = True

    _check_provider = field_validator("provider")(_chat_provider)

    @model_validator(mode="after")
    def _check_schedule(self):
        validate_schedule(self.schedule, self.timezone)
        return self


class UpdateRoutineRequest(BaseModel):
    """Omitted fields are left alone; agent_id: null unbinds the agent."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    prompt: str | None = Field(default=None, min_length=1, max_length=20000)
    agent_id: uuid.UUID | None = None
    provider: Provider | None = None
    model: str | None = Field(default=None, min_length=1, max_length=200)
    use_web_search: bool | None = None
    use_docs: bool | None = None
    schedule: dict | None = None
    timezone: str | None = None
    enabled: bool | None = None

    _check_provider = field_validator("provider")(_chat_provider)


class RoutineResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    prompt: str
    agent_id: uuid.UUID | None
    provider: Provider
    model: str
    use_web_search: bool
    use_docs: bool
    schedule: dict
    timezone: str
    enabled: bool
    next_run_at: datetime | None
    last_run_at: datetime | None
    last_status: str | None
    last_error: str | None
    conversation_id: uuid.UUID | None
    webhook_enabled: bool = Field(default=False, validation_alias="webhook_token")
    # Only set in the response that creates the token; it can't be recovered later.
    webhook_url_path: str | None = None
    created_at: datetime
    updated_at: datetime

    @field_validator("webhook_enabled", mode="before")
    @classmethod
    def _token_present(cls, token: str | None) -> bool:
        return bool(token)
