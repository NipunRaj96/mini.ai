import json
from collections.abc import AsyncIterator

import httpx

from app.modules.providers.base import (
    ChatChunk,
    ChatMessage,
    ModelInfo,
    ToolCall,
    ToolDef,
    iter_sse_json,
    shared_http_client,
)

_BASE_URL = "https://api.anthropic.com/v1"


def _to_wire(messages: list[ChatMessage]) -> tuple[str, list[dict]]:
    system = []
    wire: list[dict] = []
    for m in messages:
        if m.role == "system":
            system.append(m.content)
            continue
        if m.role == "tool":
            role = "user"
            blocks = [{"type": "tool_result", "tool_use_id": m.tool_call_id, "content": m.content}]
        elif m.role == "assistant" and m.tool_calls:
            role = "assistant"
            blocks = [{"type": "text", "text": m.content}] if m.content else []
            blocks += [
                {"type": "tool_use", "id": tc.id, "name": tc.name, "input": tc.arguments}
                for tc in m.tool_calls
            ]
        else:
            role, blocks = m.role, [{"type": "text", "text": m.content}]
        # Anthropic wants every tool_result for one assistant turn in a single user turn.
        if role == "user" and wire and wire[-1]["role"] == "user":
            wire[-1]["content"].extend(blocks)
        else:
            wire.append({"role": role, "content": blocks})
    return "\n\n".join(system), wire


class AnthropicProvider:
    def __init__(self, api_key: str, client: httpx.AsyncClient | None = None):
        self._api_key = api_key
        self._client = client or shared_http_client()

    def _headers(self) -> dict[str, str]:
        return {"x-api-key": self._api_key, "anthropic-version": "2023-06-01"}

    async def list_models(self) -> list[ModelInfo]:
        response = await self._client.get(
            f"{_BASE_URL}/models", headers=self._headers(), params={"limit": 1000}
        )
        response.raise_for_status()
        return [
            ModelInfo(id=m["id"], display_name=m.get("display_name") or m["id"])
            for m in response.json().get("data", [])
        ]

    async def stream_chat(
        self, messages: list[ChatMessage], model: str, tools: list[ToolDef] | None = None
    ) -> AsyncIterator[ChatChunk]:
        system, wire_messages = _to_wire(messages)
        payload = {"model": model, "messages": wire_messages, "max_tokens": 4096, "stream": True}
        if system:
            payload["system"] = system
        if tools:
            payload["tools"] = [
                {"name": t.name, "description": t.description, "input_schema": t.parameters}
                for t in tools
            ]

        pending_calls: dict[int, dict] = {}
        input_tokens = output_tokens = stop_reason = None

        async with self._client.stream(
            "POST", f"{_BASE_URL}/messages", headers=self._headers(), json=payload
        ) as response:
            response.raise_for_status()
            async for event in iter_sse_json(response):
                kind = event.get("type")
                if kind == "error":
                    raise RuntimeError(
                        f"Anthropic API error: {event['error'].get('message', event['error'])}"
                    )
                if kind == "message_start":
                    input_tokens = event["message"].get("usage", {}).get("input_tokens")
                elif kind == "content_block_start" and event["content_block"]["type"] == "tool_use":
                    block = event["content_block"]
                    pending_calls[event["index"]] = {"id": block["id"], "name": block["name"], "arguments": ""}
                elif kind == "content_block_delta":
                    delta = event["delta"]
                    if delta["type"] == "text_delta" and delta["text"]:
                        yield ChatChunk(delta=delta["text"])
                    elif delta["type"] == "input_json_delta" and event["index"] in pending_calls:
                        pending_calls[event["index"]]["arguments"] += delta["partial_json"]
                elif kind == "message_delta":
                    stop_reason = event.get("delta", {}).get("stop_reason") or stop_reason
                    output_tokens = event.get("usage", {}).get("output_tokens", output_tokens)

        calls = None
        if stop_reason == "tool_use":
            calls = []
            for slot in pending_calls.values():
                try:
                    args = json.loads(slot["arguments"] or "{}")
                except json.JSONDecodeError:
                    print(
                        f"Anthropic: skipping malformed tool call arguments for "
                        f"{slot['name']!r}: {slot['arguments']!r}"
                    )
                    continue
                calls.append(ToolCall(id=slot["id"], name=slot["name"], arguments=args))
        yield ChatChunk(
            delta="",
            finished=True,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            tool_calls=calls,
        )
