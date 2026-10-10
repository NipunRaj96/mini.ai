from collections.abc import Callable
from functools import partial

from app.modules.keys.models import Provider
from app.modules.providers.adapters.anthropic import AnthropicProvider
from app.modules.providers.adapters.google_ai_studio import GoogleAIStudioProvider
from app.modules.providers.adapters.groq import GroqProvider
from app.modules.providers.adapters.huggingface import HuggingFaceProvider
from app.modules.providers.adapters.openai_compat import OpenAICompatProvider
from app.modules.providers.base import LLMProvider

_ADAPTERS: dict[Provider, Callable[..., LLMProvider]] = {
    Provider.GOOGLE_AI_STUDIO: GoogleAIStudioProvider,
    Provider.GROQ: GroqProvider,
    Provider.HUGGINGFACE: HuggingFaceProvider,
    Provider.OPENAI: partial(OpenAICompatProvider, base_url="https://api.openai.com/v1"),
    Provider.OPENROUTER: partial(OpenAICompatProvider, base_url="https://openrouter.ai/api/v1"),
    Provider.ANTHROPIC: AnthropicProvider,
}


class UnsupportedProviderError(Exception):
    pass


def build_provider(provider: Provider, api_key: str) -> LLMProvider:
    adapter_cls = _ADAPTERS.get(provider)
    if adapter_cls is None:
        raise UnsupportedProviderError(provider)
    return adapter_cls(api_key=api_key)
