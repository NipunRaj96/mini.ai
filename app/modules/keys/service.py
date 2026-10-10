import uuid

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import decrypt_secret, encrypt_secret
from app.modules.keys.models import Provider, ProviderKey
from app.modules.keys.schemas import CheckKeyResponse, KeyResponse
from app.modules.providers.registry import UnsupportedProviderError, build_provider
from app.modules.search.adapters.tavily import TavilyProvider


class KeyNotFoundError(Exception):
    pass


def _mask(api_key: str) -> str:
    suffix_len = 6 if len(api_key) > 6 else 2
    return "..." + api_key[-suffix_len:]


def _to_response(key: ProviderKey, plaintext_for_mask: str | None = None) -> KeyResponse:
    masked = (
        _mask(plaintext_for_mask)
        if plaintext_for_mask
        else _mask(decrypt_secret(key.encrypted_key))
    )
    return KeyResponse(
        id=key.id,
        provider=key.provider,
        label=key.label,
        masked_key=masked,
        is_active=key.is_active,
        created_at=key.created_at,
    )


async def add_key(
    db: AsyncSession, user_id: uuid.UUID, provider: Provider, label: str, api_key: str
) -> KeyResponse:
    key = ProviderKey(
        user_id=user_id, provider=provider, label=label, encrypted_key=encrypt_secret(api_key)
    )
    db.add(key)
    await db.flush()
    return _to_response(key, plaintext_for_mask=api_key)


async def list_keys(db: AsyncSession, user_id: uuid.UUID) -> list[KeyResponse]:
    rows = (await db.scalars(select(ProviderKey).where(ProviderKey.user_id == user_id))).all()
    return [_to_response(row) for row in rows]


async def delete_key(db: AsyncSession, user_id: uuid.UUID, key_id: uuid.UUID) -> None:
    key = await db.get(ProviderKey, key_id)
    if key is None or key.user_id != user_id:
        raise KeyNotFoundError(key_id)
    await db.delete(key)
    await db.flush()


async def set_key_active(
    db: AsyncSession, user_id: uuid.UUID, key_id: uuid.UUID, is_active: bool
) -> KeyResponse:
    key = await db.get(ProviderKey, key_id)
    if key is None or key.user_id != user_id:
        raise KeyNotFoundError(key_id)
    key.is_active = is_active
    await db.flush()
    return _to_response(key)


async def get_active_key_row_for_provider(
    db: AsyncSession, user_id: uuid.UUID, provider: Provider
) -> ProviderKey | None:
    return await db.scalar(
        select(ProviderKey).where(
            ProviderKey.user_id == user_id,
            ProviderKey.provider == provider,
            ProviderKey.is_active.is_(True),
        )
        # Several active keys for one provider: the newest one wins, deterministically.
        .order_by(ProviderKey.created_at.desc())
        .limit(1)
    )


async def get_active_key_for_provider(
    db: AsyncSession, user_id: uuid.UUID, provider: Provider
) -> str | None:
    key = await get_active_key_row_for_provider(db, user_id, provider)
    return decrypt_secret(key.encrypted_key) if key else None


async def get_owned_key_plaintext(
    db: AsyncSession, user_id: uuid.UUID, key_id: uuid.UUID
) -> tuple[Provider, str]:
    key = await db.get(ProviderKey, key_id)
    if key is None or key.user_id != user_id:
        raise KeyNotFoundError(key_id)
    return key.provider, decrypt_secret(key.encrypted_key)


async def check_key(provider: Provider, api_key: str) -> CheckKeyResponse:
    # Error text is fixed per failure kind: provider messages can echo the key back.
    try:
        if provider == Provider.TAVILY:
            await TavilyProvider(api_key).search("test", max_results=1)
            return CheckKeyResponse(ok=True)
        models = await build_provider(provider, api_key).list_models()
        return CheckKeyResponse(ok=True, model_count=len(models))
    except UnsupportedProviderError:
        return CheckKeyResponse(ok=False, error="Live checks aren't available for this provider")
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        if code in (401, 403):
            return CheckKeyResponse(ok=False, error="The provider rejected this key")
        return CheckKeyResponse(ok=False, error=f"The provider returned HTTP {code}")
    except httpx.RequestError:
        return CheckKeyResponse(ok=False, error="Couldn't reach the provider")
    except Exception:
        return CheckKeyResponse(ok=False, error="The provider sent an unexpected response")
