import time

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.keys.models import Provider
from app.core.security import decrypt_secret
from app.modules.keys.service import get_active_key_for_provider, get_active_key_row_for_provider
from app.modules.providers.base import is_chat_model
from app.modules.providers.registry import UnsupportedProviderError, build_provider

router = APIRouter(prefix="/api/v1/providers", tags=["providers"])

# Provider model lists change rarely and cost a provider round trip each time. Keyed by
# the key row (and its last update) so adding, switching or editing a key misses the cache.
_MODELS_TTL_S = 600
# Note: per-process dict; entries expire, but a long-running process with many users
# could grow it -- swap for an LRU if that ever matters.
_models_cache: dict[tuple, tuple[float, list]] = {}

@router.get("")
async def list_providers(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    result = []
    for provider in Provider:
        key = await get_active_key_for_provider(db, user.id, provider)
        result.append({"provider": provider, "has_active_key": key is not None})
    return result


@router.get("/{provider}/models")
async def list_models_endpoint(
    provider: Provider,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    key_row = await get_active_key_row_for_provider(db, user.id, provider)
    if key_row is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No active key for this provider")
    cache_key = (key_row.id, key_row.encrypted_key)
    hit = _models_cache.get(cache_key)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    try:
        adapter = build_provider(provider, decrypt_secret(key_row.encrypted_key))
    except UnsupportedProviderError:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Live model listing isn't available for this provider yet"
        )
    try:
        models = [m for m in await adapter.list_models() if is_chat_model(m.id)]
        _models_cache[cache_key] = (time.monotonic() + _MODELS_TTL_S, models)
        return models
    except httpx.HTTPStatusError as exc:
        # Most commonly an invalid/expired/revoked key rejected by the
        # provider itself (401/403) -- a client-side problem, not ours.
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Couldn't fetch models from the provider (it returned {exc.response.status_code})",
        ) from exc
