import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

import httpcore
import httpx

from app.core.config import get_settings


_NAT64 = ipaddress.ip_network("64:ff9b::/96")


class UnsafeUrlError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


async def validate_server_url(url: str) -> str | None:
    """Returns the vetted IP to connect to (None when private URLs are allowed)."""
    allow_private = get_settings().allow_private_mcp_urls
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError as exc:
        raise UnsafeUrlError("Invalid server URL") from exc
    if parts.scheme != "https" and not (allow_private and parts.scheme == "http"):
        raise UnsafeUrlError("Server URL must use https")
    if not parts.hostname:
        raise UnsafeUrlError("Server URL is missing a host")
    if "@" in parts.netloc:
        raise UnsafeUrlError("Server URL must not contain credentials")
    if allow_private:
        return None
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(
            parts.hostname, port or 443, type=socket.SOCK_STREAM
        )
    except OSError as exc:
        raise UnsafeUrlError("Couldn't resolve the server's host") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if isinstance(ip, ipaddress.IPv6Address) and ip in _NAT64:
            raise UnsafeUrlError("Server URL points to a private or reserved address")
        # not is_global covers loopback/private/link-local/reserved/unspecified/CGNAT.
        if not ip.is_global or ip.is_multicast:
            raise UnsafeUrlError("Server URL points to a private or reserved address")
    return str(ipaddress.ip_address(infos[0][4][0].split("%")[0]))


class _PinnedBackend(httpcore.AsyncNetworkBackend):
    """Connects to the IP that was vetted instead of re-resolving the name, so a
    DNS answer that flips to an internal address after the check can't be used.
    TLS still verifies the certificate against the original hostname."""

    def __init__(self, host: str, ip: str):
        self._host, self._ip = host, ip
        self._inner = httpcore.AnyIOBackend()

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        if host != self._host:
            raise httpcore.ConnectError("unexpected host")
        return await self._inner.connect_tcp(self._ip, port, timeout, local_address, socket_options)

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


def pinned_transport(url: str, ip: str | None) -> httpx.AsyncHTTPTransport:
    transport = httpx.AsyncHTTPTransport()
    if ip is not None:
        transport._pool._network_backend = _PinnedBackend(urlsplit(url).hostname, ip)
    return transport
