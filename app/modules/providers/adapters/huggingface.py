import httpx

from app.modules.providers.adapters.openai_compat import OpenAICompatProvider


class HuggingFaceProvider(OpenAICompatProvider):
    label = "HuggingFace"

    def __init__(self, api_key: str, client: httpx.AsyncClient | None = None):
        super().__init__(api_key, "https://router.huggingface.co/v1", client)
