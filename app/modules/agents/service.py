import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.agents.models import Agent, OutputFormat
from app.modules.agents.schemas import ALLOWED_TOOLS, AgentResponse
from app.modules.keys.models import Provider
from app.modules.mcp_servers.service import user_owns_all_mcp_servers
from app.modules.skills.service import get_skills_by_ids


class AgentNotFoundError(Exception):
    pass


class InvalidAllowedToolError(Exception):
    pass


class InvalidMcpServerError(Exception):
    pass


class InvalidSkillError(Exception):
    pass


class InvalidModelBindingError(Exception):
    pass


def _check_allowed_tools(allowed_tools: list[str]) -> None:
    unknown = set(allowed_tools) - ALLOWED_TOOLS
    if unknown:
        raise InvalidAllowedToolError(unknown)


async def _check_mcp_server_ids(
    db: AsyncSession, user_id: uuid.UUID, mcp_server_ids: list[str]
) -> None:
    if not await user_owns_all_mcp_servers(db, user_id, mcp_server_ids):
        raise InvalidMcpServerError(mcp_server_ids)


async def _check_skill_ids(db: AsyncSession, user_id: uuid.UUID, skill_ids: list[str]) -> None:
    if len(await get_skills_by_ids(db, user_id, skill_ids)) != len(set(skill_ids)):
        raise InvalidSkillError(skill_ids)


def _check_model_binding(provider: Provider | None, model: str | None) -> None:
    if (provider is None) != (model is None):
        raise InvalidModelBindingError("default_provider and default_model must be set together")
    if provider == Provider.TAVILY:
        raise InvalidModelBindingError("tavily is a search provider, not a chat model provider")


def _to_response(agent: Agent) -> AgentResponse:
    return AgentResponse(
        id=agent.id,
        name=agent.name,
        role=agent.role,
        primary_goal=agent.primary_goal,
        output_format=agent.output_format,
        output_instructions=agent.output_instructions,
        json_schema=agent.json_schema,
        guardrail_patterns=agent.guardrail_patterns,
        allowed_tools=agent.allowed_tools,
        mcp_server_ids=agent.mcp_server_ids,
        default_provider=agent.default_provider,
        default_model=agent.default_model,
        skill_ids=agent.skill_ids,
        is_deployed=agent.is_deployed,
        created_at=agent.created_at,
        updated_at=agent.updated_at,
    )


async def create_agent(
    db: AsyncSession,
    user_id: uuid.UUID,
    name: str,
    role: str,
    primary_goal: str,
    output_format: OutputFormat,
    output_instructions: str | None,
    json_schema: dict | None,
    guardrail_patterns: list[str],
    allowed_tools: list[str],
    mcp_server_ids: list[str],
    default_provider: Provider | None = None,
    default_model: str | None = None,
    skill_ids: list[str] | None = None,
) -> AgentResponse:
    skill_ids = skill_ids or []
    _check_allowed_tools(allowed_tools)
    _check_model_binding(default_provider, default_model)
    await _check_mcp_server_ids(db, user_id, mcp_server_ids)
    await _check_skill_ids(db, user_id, skill_ids)
    agent = Agent(
        user_id=user_id,
        name=name,
        role=role,
        primary_goal=primary_goal,
        output_format=output_format,
        output_instructions=output_instructions,
        json_schema=json_schema,
        guardrail_patterns=guardrail_patterns,
        allowed_tools=allowed_tools,
        mcp_server_ids=mcp_server_ids,
        default_provider=default_provider,
        default_model=default_model,
        skill_ids=skill_ids,
    )
    db.add(agent)
    await db.flush()
    return _to_response(agent)


async def list_agents(db: AsyncSession, user_id: uuid.UUID) -> list[AgentResponse]:
    rows = (await db.scalars(select(Agent).where(Agent.user_id == user_id))).all()
    return [_to_response(row) for row in rows]


async def get_agent(db: AsyncSession, user_id: uuid.UUID, agent_id: uuid.UUID) -> AgentResponse:
    agent = await db.get(Agent, agent_id)
    if agent is None or agent.user_id != user_id:
        raise AgentNotFoundError(agent_id)
    return _to_response(agent)


async def update_agent(
    db: AsyncSession, user_id: uuid.UUID, agent_id: uuid.UUID, updates: dict
) -> AgentResponse:
    agent = await db.get(Agent, agent_id)
    if agent is None or agent.user_id != user_id:
        raise AgentNotFoundError(agent_id)
    if "allowed_tools" in updates and updates["allowed_tools"] is not None:
        _check_allowed_tools(updates["allowed_tools"])
    if "mcp_server_ids" in updates and updates["mcp_server_ids"] is not None:
        await _check_mcp_server_ids(db, user_id, updates["mcp_server_ids"])
    if updates.get("skill_ids") is not None:
        await _check_skill_ids(db, user_id, updates["skill_ids"])
    if "default_provider" in updates or "default_model" in updates:
        _check_model_binding(
            updates.get("default_provider", agent.default_provider),
            updates.get("default_model", agent.default_model),
        )
    for field, value in updates.items():
        setattr(agent, field, value)
    await db.flush()
    await db.refresh(agent)
    return _to_response(agent)


async def delete_agent(db: AsyncSession, user_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    agent = await db.get(Agent, agent_id)
    if agent is None or agent.user_id != user_id:
        raise AgentNotFoundError(agent_id)
    await db.delete(agent)
    await db.flush()


async def find_deployed_agent_by_name(
    db: AsyncSession, user_id: uuid.UUID, name: str
) -> Agent | None:
    # Names aren't unique per user, so the oldest deployed match wins deterministically.
    return await db.scalar(
        select(Agent)
        .where(
            Agent.user_id == user_id,
            Agent.is_deployed.is_(True),
            func.lower(Agent.name) == name.lower(),
        )
        .order_by(Agent.created_at, Agent.id)
        .limit(1)
    )


async def list_deployed_agents(db: AsyncSession, user_id: uuid.UUID) -> list[Agent]:
    rows = await db.scalars(
        select(Agent)
        .where(Agent.user_id == user_id, Agent.is_deployed.is_(True))
        .order_by(Agent.name)
    )
    return list(rows.all())
