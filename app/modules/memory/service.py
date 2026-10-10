import json
import re
import uuid
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import async_session_factory
from app.modules.auth.models import User
from app.modules.chat.service import Target
from app.modules.memory.models import MemorySource, UserMemory
from app.modules.providers.base import ChatMessage

MAX_AUTO_FACT_CHARS = 160
MIN_AUTO_FACT_CHARS = 12
MAX_AUTO_FACTS_PER_EXCHANGE = 2
# Messages with no first-person cue ("what is DNS?") carry nothing to remember,
# so skip the extraction call entirely.
_FIRST_PERSON = re.compile(r"\b(i|i'm|i've|i'll|i'd|me|my|mine|we|we're|our)\b", re.IGNORECASE)
# Extraction models love to "remember" what the user asked about.
_TOPIC_NOTE = re.compile(
    r"^(the )?user('s)? (asked|is asking|wants to know|wants me|requested|is curious|"
    r"is interested in (learning|knowing)|inquired|mentioned asking)",
    re.IGNORECASE,
)


class MemoryNotFoundError(Exception):
    pass


class MemoryQuotaError(Exception):
    """The user's own (manual) share of the memory allowance is full."""

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass
class Bucket:
    used_chars: int
    cap_chars: int
    share_pct: int

    @property
    def fill_pct(self) -> int:
        return min(100, round(100 * self.used_chars / self.cap_chars)) if self.cap_chars else 100


@dataclass
class MemoryUsage:
    budget_chars: int
    manual: Bucket
    auto: Bucket

    @property
    def used_chars(self) -> int:
        return self.manual.used_chars + self.auto.used_chars

    @property
    def used_pct(self) -> int:
        return min(100, round(100 * self.used_chars / self.budget_chars)) if self.budget_chars else 100


async def get_usage(db: AsyncSession, user_id: uuid.UUID) -> MemoryUsage:
    settings = get_settings()
    rows = await db.execute(
        select(UserMemory.source, func.coalesce(func.sum(func.length(UserMemory.content)), 0))
        .where(UserMemory.user_id == user_id)
        .group_by(UserMemory.source)
    )
    used = {source: int(total) for source, total in rows.all()}
    manual_share = max(0, min(100, settings.memory_manual_share_pct))
    manual_cap = settings.memory_budget_chars * manual_share // 100
    return MemoryUsage(
        budget_chars=settings.memory_budget_chars,
        manual=Bucket(used.get(MemorySource.MANUAL, 0), manual_cap, manual_share),
        auto=Bucket(
            used.get(MemorySource.AUTO, 0), settings.memory_budget_chars - manual_cap, 100 - manual_share
        ),
    )


async def list_memories(
    db: AsyncSession,
    user_id: uuid.UUID,
    scope: Literal["all", "shared"] | uuid.UUID = "all",
) -> list[UserMemory]:
    query = select(UserMemory).where(UserMemory.user_id == user_id)
    if scope == "shared":
        query = query.where(UserMemory.agent_id.is_(None))
    elif scope != "all":
        query = query.where(UserMemory.agent_id == scope)
    rows = await db.scalars(query.order_by(UserMemory.created_at.desc()))
    return list(rows.all())


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9']+", text.lower()))


def _is_duplicate(content: str, existing: list[UserMemory]) -> bool:
    """Cheap, not semantic: substring either way, or most words shared."""
    lowered, words = content.lower(), _words(content)
    for memory in existing:
        other = memory.content.lower()
        if lowered in other or other in lowered:
            return True
        other_words = _words(memory.content)
        if words and other_words and len(words & other_words) / len(words | other_words) >= 0.7:
            return True
    return False


async def add_memory(
    db: AsyncSession,
    user_id: uuid.UUID,
    content: str,
    source: MemorySource | str = MemorySource.MANUAL,
    agent_id: uuid.UUID | None = None,
) -> UserMemory | None:
    """Manual notes raise MemoryQuotaError when the user's share is full. Learned
    ones are best-effort: they make room by dropping the oldest learned note,
    never touch the user's own, and are skipped when they don't fit at all."""
    source = MemorySource(source)
    content = content.strip()
    usage = await get_usage(db, user_id)

    if source == MemorySource.MANUAL:
        if usage.manual.used_chars + len(content) > usage.manual.cap_chars:
            raise MemoryQuotaError(
                f"Your own notes are full ({usage.manual.share_pct}% of your memory allowance). "
                "Delete one to add another."
            )
    else:
        if len(content) > usage.auto.cap_chars:
            return None
        # Dedup against everything in this scope: shared, or this agent's own.
        if _is_duplicate(content, await list_memories(db, user_id, scope=agent_id or "shared")):
            return None
        overflow = usage.auto.used_chars + len(content) - usage.auto.cap_chars
        if overflow > 0:
            oldest_first = await db.scalars(
                select(UserMemory)
                .where(UserMemory.user_id == user_id, UserMemory.source == MemorySource.AUTO)
                .order_by(UserMemory.created_at)
            )
            for memory in oldest_first:
                if overflow <= 0:
                    break
                overflow -= len(memory.content)
                await db.delete(memory)
            await db.flush()

    memory = UserMemory(user_id=user_id, agent_id=agent_id, content=content, source=source)
    db.add(memory)
    await db.flush()
    return memory


async def clear_auto_memories(db: AsyncSession, user_id: uuid.UUID) -> None:
    await db.execute(
        delete(UserMemory).where(UserMemory.user_id == user_id, UserMemory.source == MemorySource.AUTO)
    )


async def delete_memory(db: AsyncSession, user_id: uuid.UUID, memory_id: uuid.UUID) -> None:
    memory = await db.get(UserMemory, memory_id)
    if memory is None or memory.user_id != user_id:
        raise MemoryNotFoundError(memory_id)
    await db.delete(memory)
    await db.flush()


def _bullets(memories: list[UserMemory]) -> str:
    return "\n".join(f"- {memory.content}" for memory in memories)


async def get_memory_context_block(
    db: AsyncSession, user_id: uuid.UUID, agent_id: uuid.UUID | None = None
) -> str | None:
    user = await db.get(User, user_id)
    if user is None or not user.memory_enabled:
        return None
    parts = []
    shared = await list_memories(db, user_id, scope="shared")
    if shared:
        parts.append(
            "What you know about this user from past interactions (use only if genuinely "
            "relevant to the current message, don't force it into unrelated replies):\n"
            f"{_bullets(shared)}"
        )
    if agent_id is not None:
        learned = await list_memories(db, user_id, scope=agent_id)
        if learned:
            parts.append(f"What you've learned in your role as this agent:\n{_bullets(learned)}")
    return "\n\n".join(parts) or None


def _clean_facts(raw) -> list[str]:
    facts = []
    for fact in raw if isinstance(raw, list) else []:
        if not isinstance(fact, str):
            continue
        fact = fact.strip().rstrip(".")
        if MIN_AUTO_FACT_CHARS <= len(fact) <= MAX_AUTO_FACT_CHARS and not _TOPIC_NOTE.match(fact):
            facts.append(fact)
    return facts[:MAX_AUTO_FACTS_PER_EXCHANGE]


async def extract_and_save_memories(
    user_id: uuid.UUID,
    message: str,
    target: Target,
    agent_id: uuid.UUID | None = None,
) -> None:
    """Best-effort, fire-and-forget: a throwaway extraction call straight to
    `target`'s adapter (same bypass-persistence pattern as deep_research.py's
    _ask_judge), run as a BackgroundTask after the response has already been
    streamed. Opens its own DB session since the request's session is gone by
    the time this runs. Any failure (bad JSON, provider error, whatever) is
    logged and swallowed -- same isolation convention as every other
    best-effort call in chat/router.py (judge calls, web search, deep research).

    Only the user's own message is read: facts the assistant stated, or topics
    the user merely asked about, are not facts about the user.
    """
    if not _FIRST_PERSON.search(message):
        return
    try:
        # Re-check here, not just at the scheduling call site -- this runs as a
        # BackgroundTask after the response is gone, and the user could disable
        # memory in the gap between scheduling and this actually running.
        async with async_session_factory() as guard_session:
            user = await guard_session.get(User, user_id)
            if user is None or not user.memory_enabled:
                return

        prompt = (
            "Below is a message a user sent to an assistant. Extract at most 2 facts about the "
            "USER THEMSELVES that they stated outright and that will still matter in a month: "
            "their role or profession, tools and languages they use, location, long-term goals, "
            "lasting preferences about how answers should be written, hard constraints.\n"
            "NEVER extract: what they asked about, topics or tasks in this conversation, "
            "anything the assistant said, opinions about a reply, one-off details, or guesses.\n"
            "Each fact: one short sentence under 20 words, starting with 'The user' or a verb.\n"
            "Output ONLY a JSON array of strings. Output [] when nothing qualifies -- that is "
            "the right answer most of the time.\n\n"
            f"Message:\n\"\"\"\n{message[:1500]}\n\"\"\""
        )
        text = ""
        async for chunk in target.adapter.stream_chat(
            [ChatMessage(role="user", content=prompt)], target.model
        ):
            text += chunk.delta

        # Models often wrap the array in prose or a code fence.
        start, end = text.find("["), text.rfind("]")
        facts = _clean_facts(json.loads(text[start : end + 1])) if start != -1 and end > start else []
        if not facts:
            return

        async with async_session_factory() as session:
            for fact in facts:
                await add_memory(session, user_id, fact, source=MemorySource.AUTO, agent_id=agent_id)
            await session.commit()
    except Exception as exc:
        print(f"memory extraction failed: {exc!r}")
