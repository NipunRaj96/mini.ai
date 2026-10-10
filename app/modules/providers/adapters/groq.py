import httpx

from app.modules.providers.adapters.openai_compat import OpenAICompatProvider


class GroqProvider(OpenAICompatProvider):
    label = "Groq"

    def __init__(self, api_key: str, client: httpx.AsyncClient | None = None):
        super().__init__(api_key, "https://api.groq.com/openai/v1", client)
