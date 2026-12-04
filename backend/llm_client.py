"""Unified LLM client supporting Gemini and OpenRouter/OpenAI-compatible APIs.

Strictly reports exact token counts returned by the provider response (never estimated).
"""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass
class LLMResponse:
    model: str
    text: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    latency_ms: int


def _call_with_retry(fn):
    """Retry transient 503/429 rate/availability spikes with short backoff."""
    last_exc: Exception | None = None
    for attempt, delay in enumerate((0.0, 1.5, 3.0)):
        if delay:
            time.sleep(delay)
        try:
            start = time.perf_counter()
            result = fn()
            latency_ms = int((time.perf_counter() - start) * 1000)
            return result, latency_ms
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            if ("503" in msg or "429" in msg or "UNAVAILABLE" in msg or "rate" in msg.lower()) and attempt < 2:
                continue
            raise
    assert last_exc is not None
    raise last_exc


def call_model(
    prompt: str,
    system_instruction: str = "",
    provider: str | None = None,
    model: str | None = None,
    json_mode: bool = True,
) -> LLMResponse:
    """Invoke configured LLM and return response text + exact API-reported token counts."""
    active_provider = (provider or os.getenv("LLM_PROVIDER", "gemini")).strip().lower()
    active_model = (model or os.getenv("LLM_MODEL", "gemini-3.5-flash-lite")).strip()

    start = time.perf_counter()

    if active_provider == "gemini":
        from google import genai
        from google.genai import types

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not set in .env")

        client = genai.Client(api_key=api_key)
        config_kwargs: dict = {"temperature": 0.0}
        if system_instruction:
            config_kwargs["system_instruction"] = system_instruction
        if json_mode:
            config_kwargs["response_mime_type"] = "application/json"

        resp, latency_ms = _call_with_retry(
            lambda: client.models.generate_content(
                model=active_model,
                contents=prompt,
                config=types.GenerateContentConfig(**config_kwargs),
            )
        )
        usage = resp.usage_metadata
        in_tok = int(getattr(usage, "prompt_token_count", 0) or 0)
        out_tok = int(getattr(usage, "candidates_token_count", 0) or 0)
        tot_tok = int(getattr(usage, "total_token_count", 0) or (in_tok + out_tok))
        return LLMResponse(
            model=active_model,
            text=(resp.text or "").strip(),
            input_tokens=in_tok,
            output_tokens=out_tok,
            total_tokens=tot_tok,
            latency_ms=latency_ms,
        )

    if active_provider in {"openrouter", "openai", "ollama"}:
        from openai import OpenAI

        if active_provider == "openrouter":
            api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
            base_url = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
            if not api_key:
                raise RuntimeError("OPENROUTER_API_KEY is not set in .env")
        elif active_provider == "ollama":
            api_key = "ollama"
            base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1")
        else:
            api_key = os.getenv("OPENAI_API_KEY", "").strip()
            base_url = None
            if not api_key:
                raise RuntimeError("OPENAI_API_KEY is not set in .env")

        client = OpenAI(api_key=api_key, base_url=base_url)
        messages = []
        if system_instruction:
            messages.append({"role": "system", "content": system_instruction})
        messages.append({"role": "user", "content": prompt})

        kwargs: dict = {
            "model": active_model,
            "messages": messages,
            "temperature": 0.0,
        }
        if json_mode and active_provider != "openrouter":
            kwargs["response_format"] = {"type": "json_object"}

        resp, latency_ms = _call_with_retry(
            lambda: client.chat.completions.create(**kwargs)
        )
        content = (resp.choices[0].message.content or "").strip()
        usage = resp.usage
        in_tok = int(getattr(usage, "prompt_tokens", 0) or 0)
        out_tok = int(getattr(usage, "completion_tokens", 0) or 0)
        tot_tok = int(getattr(usage, "total_tokens", 0) or (in_tok + out_tok))
        return LLMResponse(
            model=active_model,
            text=content,
            input_tokens=in_tok,
            output_tokens=out_tok,
            total_tokens=tot_tok,
            latency_ms=latency_ms,
        )

    raise ValueError(f"Unsupported LLM_PROVIDER: {active_provider}")
