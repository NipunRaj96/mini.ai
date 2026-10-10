from functools import lru_cache
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    jwt_secret_key: str

    @field_validator("database_url")
    @classmethod
    def _asyncpg_url(cls, value: str) -> str:
        """Hosted databases hand out libpq-style URLs (postgres://…?sslmode=require
        &channel_binding=require); asyncpg wants its own driver prefix and `ssl=`."""
        value = value.strip()
        for prefix in ("postgres://", "postgresql://"):
            if value.startswith(prefix):
                value = "postgresql+asyncpg://" + value[len(prefix):]
        parts = urlsplit(value)
        query = [
            ("ssl" if key == "sslmode" else key, val)
            for key, val in parse_qsl(parts.query)
            if key != "channel_binding"
        ]
        return urlunsplit(parts._replace(query=urlencode(query)))

    @field_validator("jwt_secret_key")
    @classmethod
    def _jwt_secret_key_must_be_strong(cls, value: str) -> str:
        # No default exists (a missing env var already fails startup) -- this
        # guards the other way, a *present* but weak/short value that would
        # otherwise silently work and make every issued token brute-forceable.
        if len(value) < 32:
            raise ValueError("JWT_SECRET_KEY must be at least 32 characters")
        return value
    jwt_access_token_expire_minutes: int = 30
    jwt_refresh_token_expire_days: int = 30
    encryption_master_key: str
    google_oauth_client_id: str = ""
    google_oauth_client_secret: str = ""
    github_oauth_client_id: str = ""
    github_oauth_client_secret: str = ""
    miniai_system_groq_api_key: str = ""
    miniai_system_tavily_api_key: str = ""
    redis_url: str = "redis://localhost:6379"
    # Connection pool per process. Small hosted databases allow few connections.
    db_pool_size: int = 20
    db_pool_overflow: int = 30
    # Run the background worker inside the API process, so a single free web
    # service can serve everything. Use a separate worker process when you can.
    run_worker_in_api: bool = False
    allow_private_mcp_urls: bool = False
    # Daily allowances for the platform's own Groq (titles) and Tavily (search
    # fallback) keys. A user's own Tavily key is never limited here.
    # Each user's memory allowance, in characters (~4 per token): everything saved
    # is sent with every chat, so it is a hard budget, split between notes the
    # user wrote and notes the app learned on its own.
    memory_budget_chars: int = 6000
    memory_manual_share_pct: int = 60
    system_titles_per_user_daily: int = 40
    system_searches_per_user_daily: int = 30
    system_calls_global_daily: int = 3000
    # Interactive API docs list every endpoint; turn them off in production.
    api_docs_enabled: bool = True
    # Comma-separated origins the SPA is served from (Vite dev server by default).
    cors_origins: str = "http://localhost:5173"

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
