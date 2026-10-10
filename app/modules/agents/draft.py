"""Turns a plain-language description into an unsaved agent definition the
user reviews in the Agent Console before creating it."""

import json
import re

from pydantic import ValidationError

from app.modules.agents.models import OutputFormat
from app.modules.agents.schemas import ALLOWED_TOOLS, CreateAgentRequest
from app.modules.providers.base import ChatMessage, LLMProvider

_PROMPT = """Design an AI agent from this description. Reply with ONLY a JSON object, no prose, no code fences:
{{
  "name": short name, 1-3 words,
  "role": one or two sentences, second person ("You are ..."),
  "primary_goal": one sentence,
  "output_format": one of "structured_markdown", "executive_brief", "strict_json", "custom",
  "output_instructions": string or null (only for "custom"),
  "guardrail_patterns": list of short lowercase phrases the agent must refuse to engage with (often empty),
  "allowed_tools": subset of ["web_search", "docs", "deep_research", "delegate"] the agent genuinely needs
}}
Pick "web_search" for anything about current events, prices or live facts; "docs" when it works with the user's files;
"deep_research" only for thorough multi-source research (never together with "web_search").

Description: {description}"""

_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$")


class DraftError(Exception):
    pass


def _parse(text: str) -> CreateAgentRequest:
    raw = _FENCE.sub("", text.strip())
    start, end = raw.find("{"), raw.rfind("}")
    data = json.loads(raw[start : end + 1])
    if not isinstance(data, dict):
        raise ValueError("not an object")
    tools = [t for t in data.get("allowed_tools") or [] if t in ALLOWED_TOOLS - {"mcp"}]
    if "deep_research" in tools and "web_search" in tools:
        tools.remove("deep_research")
    fmt = data.get("output_format")
    return CreateAgentRequest(
        name=str(data.get("name") or "").strip()[:60],
        role=str(data.get("role") or "").strip(),
        primary_goal=str(data.get("primary_goal") or "").strip(),
        output_format=fmt if fmt in {f.value for f in OutputFormat} else OutputFormat.STRUCTURED_MARKDOWN,
        output_instructions=data.get("output_instructions") if fmt == "custom" else None,
        guardrail_patterns=[str(p) for p in data.get("guardrail_patterns") or []][:10],
        allowed_tools=tools,
    )


async def draft_agent(adapter: LLMProvider, model: str, description: str) -> CreateAgentRequest:
    messages = [ChatMessage(role="user", content=_PROMPT.format(description=description))]
    for _ in range(2):  # one retry: small models sometimes wrap or truncate the JSON
        text = ""
        async for chunk in adapter.stream_chat(messages, model):
            text += chunk.delta
        try:
            draft = _parse(text)
        except (ValueError, ValidationError):
            continue
        if draft.name and draft.role and draft.primary_goal:
            return draft
    raise DraftError("Couldn't turn that description into an agent. Try adding a little more detail.")
