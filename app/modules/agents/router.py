import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import limiter
from app.db.session import get_db
from app.modules.agents.draft import DraftError, draft_agent
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.agents.schemas import (
    AgentResponse,
    CreateAgentRequest,
    DraftAgentRequest,
    UpdateAgentRequest,
)
from app.modules.agents.service import (
    AgentNotFoundError,
    InvalidAllowedToolError,
    InvalidMcpServerError,
    InvalidModelBindingError,
    InvalidSkillError,
    create_agent,
    delete_agent,
    get_agent,
    list_agents,
    update_agent,
)

from app.modules.keys.service import get_active_key_for_provider
from app.modules.providers.registry import UnsupportedProviderError, build_provider

router = APIRouter(prefix="/api/v1/agents", tags=["agents"])


@router.post("/draft", response_model=CreateAgentRequest)
@limiter.limit("10/minute")
async def draft_agent_endpoint(
    request: Request,
    body: DraftAgentRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Unsaved suggestion only; the user edits and creates it explicitly."""
    api_key = await get_active_key_for_provider(db, user.id, body.provider)
    if api_key is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"No active key for provider {body.provider.value}")
    try:
        adapter = build_provider(body.provider, api_key)
        return await draft_agent(adapter, body.model, body.description)
    except UnsupportedProviderError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This provider can't be used for chat") from exc
    except DraftError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "The model provider returned an error") from exc


@router.post("", response_model=AgentResponse, status_code=status.HTTP_201_CREATED)
async def create_agent_endpoint(
    body: CreateAgentRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        result = await create_agent(
            db,
            user.id,
            body.name,
            body.role,
            body.primary_goal,
            body.output_format,
            body.output_instructions,
            body.json_schema,
            body.guardrail_patterns,
            body.allowed_tools,
            body.mcp_server_ids,
            body.default_provider,
            body.default_model,
            body.skill_ids,
        )
    except InvalidAllowedToolError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown tool(s): {exc}") from exc
    except InvalidMcpServerError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown MCP server(s): {exc}") from exc
    except InvalidSkillError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown skill(s): {exc}") from exc
    except InvalidModelBindingError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    await db.commit()
    return result


@router.get("", response_model=list[AgentResponse])
async def list_agents_endpoint(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    return await list_agents(db, user.id)


@router.get("/{agent_id}", response_model=AgentResponse)
async def get_agent_endpoint(
    agent_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await get_agent(db, user.id, agent_id)
    except AgentNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found") from exc


@router.patch("/{agent_id}", response_model=AgentResponse)
async def update_agent_endpoint(
    agent_id: uuid.UUID,
    body: UpdateAgentRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    updates = body.model_dump(exclude_unset=True)
    # Explicit null on a non-nullable list means "leave it", not "violate NOT NULL".
    for field in ("guardrail_patterns", "allowed_tools", "mcp_server_ids", "skill_ids"):
        if field in updates and updates[field] is None:
            del updates[field]
    try:
        result = await update_agent(db, user.id, agent_id, updates)
    except AgentNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found") from exc
    except InvalidAllowedToolError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown tool(s): {exc}") from exc
    except InvalidMcpServerError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown MCP server(s): {exc}") from exc
    except InvalidSkillError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unknown skill(s): {exc}") from exc
    except InvalidModelBindingError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    await db.commit()
    return result


@router.delete("/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_agent_endpoint(
    agent_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await delete_agent(db, user.id, agent_id)
    except AgentNotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Agent not found") from exc
    await db.commit()
