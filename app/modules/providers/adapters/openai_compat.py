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


def _to_wire_messages(messages: list[ChatMessage]) -> list[dict]:
    wire = []
    for m in messages:
        if m.role == "tool":
            wire.append({"role": "tool", "tool_call_id": m.tool_call_id, "content": m.content})
        elif m.role == "assistant" and m.tool_calls:
            wire.append(
                {
                    "role": "assistant",
                    "content": m.content,
                    "tool_calls": [
                        {
                            "id": tc.id,
                            "type": "function",
                            "function": {"name": tc.name, "arguments": json.dumps(tc.arguments)},
                        }
                        for tc in m.tool_calls
                    ],
                }
            )
        else:
            wire.append({"role": m.role, "content": m.content})
    return wire


def _to_wire_tools(tools: list[ToolDef]) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {"name": t.name, "description": t.description, "parameters": t.parameters},
        }
        for t in tools
    ]


class OpenAICompatProvider:
    label = "Provider"

    def __init__(self, api_key: str, base_url: str, client: httpx.AsyncClient | None = None):
        self._api_key = api_key
        self._base_url = base_url
        self._client = client or shared_http_client()

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._api_key}"}

    async def list_models(self) -> list[ModelInfo]:
        response = await self._client.get(f"{self._base_url}/models", headers=self._headers())
        response.raise_for_status()
        return [
            ModelInfo(
                id=m["id"],
                display_name=m.get("name") or m["id"],
                context_window=m.get("context_window") or m.get("context_length"),
            )
            for m in response.json().get("data", [])
        ]

    async def stream_chat(
        self, messages: list[ChatMessage], model: str, tools: list[ToolDef] | None = None
    ) -> AsyncIterator[ChatChunk]:
        payload = {
            "model": model,
            "messages": _to_wire_messages(messages),
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if tools:
            payload["tools"] = _to_wire_tools(tools)

        # Tool-call argument fragments stream in per-index across chunks and
        # only become valid JSON once fully concatenated -- accumulate here,
        # keyed by the `index` OpenAI's wire format uses for parallel calls.
        pending_calls: dict[int, dict] = {}
        usage: dict = {}

        async with self._client.stream(
            "POST", f"{self._base_url}/chat/completions", headers=self._headers(), json=payload
        ) as response:
            response.raise_for_status()
            async for event in iter_sse_json(response):
                if "error" in event:
                    raise RuntimeError(
                        f"{self.label} API error: {event['error'].get('message', event['error'])}"
                    )
                # Usage trails the finish_reason chunk (include_usage) or rides on it (Groq's x_groq).
                usage = event.get("usage") or event.get("x_groq", {}).get("usage") or usage
                for choice in event.get("choices") or []:
                    delta_obj = choice.get("delta") or {}
                    for frag in delta_obj.get("tool_calls") or []:
                        slot = pending_calls.setdefault(
                            frag["index"], {"id": None, "name": None, "arguments": ""}
                        )
                        if frag.get("id"):
                            slot["id"] = frag["id"]
                        fn = frag.get("function") or {}
                        if fn.get("name"):
                            slot["name"] = fn["name"]
                        if fn.get("arguments"):
                            slot["arguments"] += fn["arguments"]
                    if delta_obj.get("content"):
                        yield ChatChunk(delta=delta_obj["content"])

        calls = []
        for slot in pending_calls.values():
            try:
                args = json.loads(slot["arguments"] or "{}")
            except json.JSONDecodeError:
                print(
                    f"{self.label}: skipping malformed tool call arguments for "
                    f"{slot['name']!r}: {slot['arguments']!r}"
                )
                continue
            calls.append(ToolCall(id=slot["id"], name=slot["name"], arguments=args))
        yield ChatChunk(
            delta="",
            finished=True,
            input_tokens=usage.get("prompt_tokens"),
            output_tokens=usage.get("completion_tokens"),
            tool_calls=calls if pending_calls else None,
        )
