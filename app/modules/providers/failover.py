from collections.abc import AsyncIterator

import httpx

from app.modules.providers.base import ChatChunk, ChatMessage, LLMProvider, ModelInfo, ToolDef

# Statuses where another key for the same provider can still succeed: rate limited,
# out of credits, or refused. Anything else (bad request, outage) would fail the same way.
FAILOVER_STATUSES = {401, 402, 403, 429}


class FailoverProvider:
    """Several keys for one provider, tried in order. A key that is rate limited or
    refused hands over to the next one, but only before any text has streamed --
    switching mid-answer would repeat what the user already read."""

    def __init__(self, adapters: list[LLMProvider]):
        self._adapters = adapters

    async def list_models(self) -> list[ModelInfo]:
        return await self._adapters[0].list_models()

    async def stream_chat(
        self, messages: list[ChatMessage], model: str, tools: list[ToolDef] | None = None
    ) -> AsyncIterator[ChatChunk]:
        for i, adapter in enumerate(self._adapters):
            started = False
            try:
                async for chunk in adapter.stream_chat(messages, model, tools=tools):
                    started = True
                    yield chunk
                return
            except httpx.HTTPStatusError as exc:
                last = i == len(self._adapters) - 1
                if started or last or exc.response.status_code not in FAILOVER_STATUSES:
                    raise
