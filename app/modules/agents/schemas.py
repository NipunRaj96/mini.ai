import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.modules.agents.models import OutputFormat
from app.modules.keys.models import Provider

ALLOWED_TOOLS = {"web_search", "docs", "deep_research", "delegate", "mcp"}


class DraftAgentRequest(BaseModel):
    description: str = Field(min_length=3, max_length=2000)
    provider: Provider
    model: str


class CreateAgentRequest(BaseModel):
    name: str
    role: str
    primary_goal: str
    output_format: OutputFormat = OutputFormat.STRUCTURED_MARKDOWN
    output_instructions: str | None = None
    json_schema: dict | None = None
    guardrail_patterns: list[str] = []
    allowed_tools: list[str] = []
    mcp_server_ids: list[str] = []
    default_provider: Provider | None = None
    default_model: str | None = Field(default=None, min_length=1)
    skill_ids: list[str] = []


class UpdateAgentRequest(BaseModel):
    name: str | None = None
    role: str | None = None
    primary_goal: str | None = None
    output_format: OutputFormat | None = None
    output_instructions: str | None = None
    json_schema: dict | None = None
    guardrail_patterns: list[str] | None = None
    allowed_tools: list[str] | None = None
    mcp_server_ids: list[str] | None = None
    default_provider: Provider | None = None
    default_model: str | None = Field(default=None, min_length=1)
    skill_ids: list[str] | None = None
    is_deployed: bool | None = None


class AgentResponse(BaseModel):
    id: uuid.UUID
    name: str
    role: str
    primary_goal: str
    output_format: OutputFormat
    output_instructions: str | None
    json_schema: dict | None
    guardrail_patterns: list[str]
    allowed_tools: list[str]
    mcp_server_ids: list[str]
    default_provider: Provider | None
    default_model: str | None
    skill_ids: list[str]
    is_deployed: bool
    created_at: datetime
    updated_at: datetime
