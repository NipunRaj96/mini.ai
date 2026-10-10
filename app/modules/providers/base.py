import asyncio
import json
import weakref
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Literal, Protocol

import httpx


@dataclass
class ToolDef:
    """One tool the model may call -- name/description/JSON-schema parameters,
    the same shape every provider's native or OpenAI-compatible tool-calling
    API expects. Adapters translate this into their own wire format."""

    name: str
    description: str
    parameters: dict


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict


@dataclass
class ChatMessage:
    role: Literal["user", "assistant", "system", "tool"]
    content: str
    # Set on a "tool" message: which ToolCall.id this is the result for.
    tool_call_id: str | None = None
    # Set on an "assistant" message that requested calls, so replaying it as
    # history (alongside the matching "tool" result messages) round-trips
    # correctly through providers that require the pairing.
    tool_calls: list[ToolCall] | None = None


@dataclass
class ChatChunk:
    delta: str
    finished: bool = False
    input_tokens: int | None = None
    output_tokens: int | None = None
    # Set on the chunk that ends the stream when the model chose to call
    # tools instead of (or after) producing text -- the caller executes each
    # call and continues the conversation with the results, it never reaches
    # the user as-is.
    tool_calls: list[ToolCall] | None = None


@dataclass
class ModelInfo:
    id: str
    display_name: str
    context_window: int | None = None


# Model lists mix in speech, image, music, embedding and safety-classifier models
# that can't answer a chat message.
NON_CHAT_MARKERS = (
    "whisper", "tts", "orpheus", "embed", "guard", "moderation", "dall-e",
    "image", "transcribe", "audio", "speech", "rerank", "veo", "imagen", "aqa",
    "lyria", "banana", "robotics", "computer-use", "deep-research", "antigravity",
)


def is_chat_model(model_id: str) -> bool:
    lowered = model_id.lower()
    return not any(marker in lowered for marker in NON_CHAT_MARKERS)


class LLMProvider(Protocol):
    async def list_models(self) -> list[ModelInfo]: ...

    def stream_chat(
        self, messages: list[ChatMessage], model: str, tools: list[ToolDef] | None = None
    ) -> AsyncIterator[ChatChunk]: ...


async def iter_sse_json(response) -> AsyncIterator[dict]:
    """Parsed JSON of each SSE `data:` line, stopping at `[DONE]`."""
    async for line in response.aiter_lines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        raw = line.removeprefix("data:").strip()
        if raw == "[DONE]":
            return
        yield json.loads(raw)


_shared_clients: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, httpx.AsyncClient]" = (
    weakref.WeakKeyDictionary()
)


def shared_http_client() -> httpx.AsyncClient:
    """One pooled client per event loop for all provider calls: reuses TLS
    connections across requests instead of opening (and leaking) a client per turn."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:  # built outside a loop (sync callers): nothing to share
        return httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0))
    client = _shared_clients.get(loop)
    if client is None or client.is_closed:
        client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0))
        _shared_clients[loop] = client
    return client
