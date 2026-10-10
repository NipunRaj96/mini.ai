"""Minimal MCP client over the Streamable HTTP transport (JSON-RPC 2.0 via POST)."""

import asyncio
import json
from dataclasses import dataclass

import httpx

from app.modules.mcp_servers.net import pinned_transport, validate_server_url

PROTOCOL_VERSION = "2025-06-18"
MAX_PAGES = 10
MAX_TEXT = 8000
MAX_TOOLS = 200
# A user's own server must not be able to exhaust our memory.
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
_TIMEOUT = httpx.Timeout(60, connect=10)
# Per-read timeout alone lets a server trickle keepalives forever.
_TOTAL_TIMEOUT_S = 120


class McpError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass
class McpTool:
    name: str
    description: str
    input_schema: dict


def _client(url: str, ip: str | None) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=_TIMEOUT, transport=pinned_transport(url, ip))


async def _capped_lines(resp):
    total = 0
    async for line in resp.aiter_lines():
        total += len(line) + 1
        if total > MAX_RESPONSE_BYTES:
            raise McpError("The server's response was too large")
        yield line


async def _capped_body(resp) -> bytes:
    body = bytearray()
    async for chunk in resp.aiter_bytes():
        body += chunk
        if len(body) > MAX_RESPONSE_BYTES:
            raise McpError("The server's response was too large")
    return bytes(body)


async def _read_sse(lines, rpc_id) -> dict:
    data: list[str] = []

    def match():
        msg = json.loads("\n".join(data)) if data else None
        data.clear()
        return msg if isinstance(msg, dict) and msg.get("id") == rpc_id else None

    async for line in lines:
        if line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))
        elif line == "" and (msg := match()):
            return msg
    if msg := match():
        return msg
    raise McpError("The server closed the stream without a response")


async def _rpc(client, url, headers, method, params, id) -> tuple[dict | None, str | None]:
    """Returns (result, Mcp-Session-Id header). Notifications (id None) return no result."""
    payload = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        payload["params"] = params
    if id is not None:
        payload["id"] = id
    async with client.stream("POST", url, headers=headers, json=payload) as resp:
        resp.raise_for_status()
        session_id = resp.headers.get("mcp-session-id")
        if id is None:
            return None, session_id
        if resp.headers.get("content-type", "").startswith("text/event-stream"):
            msg = await _read_sse(_capped_lines(resp), id)
        else:
            msg = json.loads(await _capped_body(resp))
    if not isinstance(msg, dict):
        raise McpError("The server sent an invalid response")
    if "error" in msg:
        err = msg["error"] if isinstance(msg["error"], dict) else {}
        raise McpError(f"MCP error {err.get('code')}: {err.get('message')}"[:200])
    return msg.get("result") or {}, session_id


async def _open_session(client, url, token) -> dict:
    headers = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    result, session_id = await _rpc(client, url, headers, "initialize", {
        "protocolVersion": PROTOCOL_VERSION,
        "capabilities": {},
        "clientInfo": {"name": "mini.ai", "version": "0.1"},
    }, 0)
    if session_id:
        headers["Mcp-Session-Id"] = session_id
    headers["MCP-Protocol-Version"] = str(result.get("protocolVersion") or PROTOCOL_VERSION)
    await _rpc(client, url, headers, "notifications/initialized", None, None)
    return headers


async def list_tools(url: str, token: str | None) -> list[McpTool]:
    ip = await validate_server_url(url)
    tools: list[McpTool] = []
    async with asyncio.timeout(_TOTAL_TIMEOUT_S), _client(url, ip) as client:
        headers = await _open_session(client, url, token)
        cursor = None
        for page in range(1, MAX_PAGES + 1):
            params = {"cursor": cursor} if cursor else {}
            result, _ = await _rpc(client, url, headers, "tools/list", params, page)
            tools += [
                McpTool(
                    name=t["name"],
                    description=t.get("description") or "",
                    input_schema=t.get("inputSchema") or {"type": "object", "properties": {}},
                )
                for t in result.get("tools") or []
            ]
            cursor = result.get("nextCursor")
            if not cursor or len(tools) >= MAX_TOOLS:
                break
    return tools[:MAX_TOOLS]


def _result_text(result: dict) -> str:
    content = result.get("content") or []
    texts = [c.get("text", "") for c in content if c.get("type") == "text"]
    if not texts and result.get("structuredContent") is not None:
        text = json.dumps(result["structuredContent"])
    else:
        text = "\n".join(
            c.get("text", "") if c.get("type") == "text" else f"[{c.get('type')} content omitted]"
            for c in content
        )
    if result.get("isError"):
        text = f"tool failed: {text}"
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT] + "… (truncated)"


async def call_tool(url: str, token: str | None, name: str, arguments: dict) -> str:
    ip = await validate_server_url(url)
    async with asyncio.timeout(_TOTAL_TIMEOUT_S), _client(url, ip) as client:
        headers = await _open_session(client, url, token)
        result, _ = await _rpc(client, url, headers, "tools/call", {"name": name, "arguments": arguments}, 1)
    return _result_text(result)
