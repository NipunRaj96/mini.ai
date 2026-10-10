import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.core.config import get_settings
from app.db.base import Base
from app.modules.actions import models as actions_models  # noqa: F401
from app.modules.agents import models as agents_models  # noqa: F401
from app.modules.auth import models as auth_models  # noqa: F401
from app.modules.chat import models as chat_models  # noqa: F401
from app.modules.docs import models as docs_models  # noqa: F401
from app.modules.keys import models as keys_models  # noqa: F401
from app.modules.mcp_servers import models as mcp_servers_models  # noqa: F401
from app.modules.memory import models as memory_models  # noqa: F401
from app.modules.routines import models as routines_models  # noqa: F401
from app.modules.skills import models as skills_models  # noqa: F401
from app.modules.usage import models as usage_models  # noqa: F401

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata
config.set_main_option("sqlalchemy.url", get_settings().database_url)


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(url=url, target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection):
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
