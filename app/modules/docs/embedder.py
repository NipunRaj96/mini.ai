import asyncio
import threading
from typing import Protocol

from fastembed import TextEmbedding


class Embedder(Protocol):
    async def embed(self, texts: list[str]) -> list[list[float]]: ...


class FastEmbedEmbedder:
    """Loads the ONNX model on first use, in a worker thread: loading takes seconds on a
    small CPU, and doing it on the event loop would freeze every open chat stream."""

    def __init__(self, model_name: str = "sentence-transformers/all-MiniLM-L6-v2"):
        self._model_name = model_name
        self._model: TextEmbedding | None = None
        self._load_lock = threading.Lock()

    def _model_now(self) -> TextEmbedding:
        with self._load_lock:
            if self._model is None:
                self._model = TextEmbedding(model_name=self._model_name)
            return self._model

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return await asyncio.to_thread(lambda: [v.tolist() for v in self._model_now().embed(texts)])
