import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class AddMcpServerRequest(BaseModel):
    name: str
    connection_url: str
    token: str | None = None


class UpdateMcpServerRequest(BaseModel):
    name: str | None = None
    connection_url: str | None = None
    token: str | None = None
    is_active: bool | None = None
    tool_policy: Literal["ask", "auto"] | None = None
    # Replaces the whole map; tools not listed follow tool_policy.
    tool_overrides: dict[str, Literal["ask", "auto", "deny"]] | None = None


class McpServerResponse(BaseModel):
    id: uuid.UUID
    name: str
    connection_url: str
    has_token: bool
    is_active: bool
    tool_policy: str
    tool_count: int | None
    tool_overrides: dict[str, str] = {}
    created_at: datetime


class McpToolSummary(BaseModel):
    name: str
    description: str


class McpServerTestResult(BaseModel):
    ok: bool
    tools: list[McpToolSummary] = []
    error: str | None = None
