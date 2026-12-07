"""Cliente LLM basado en el SDK oficial de OpenAI apuntando a NVIDIA NIM."""

from __future__ import annotations

import json
import re
import time
from typing import Any

from django.conf import settings
from openai import APIConnectionError, APIError, APITimeoutError, AuthenticationError, OpenAI, RateLimitError


class LLMUnavailableError(RuntimeError):
    """Error controlado cuando el proveedor LLM no está configurado o falla."""

    def __init__(self, message: str, code: str = 'llm_unavailable'):
        super().__init__(message)
        self.code = code


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extrae el primer objeto JSON válido de una salida de texto del LLM."""
    text = (raw_text or '').strip()
    # Eliminar posibles bloques <think>...</think>
    text = re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL).strip()
    # Eliminar cercas markdown ```json ... ```
    fence_match = re.search(r'```(?:json)?\s*(\{.*?\})\s*```', text, flags=re.DOTALL)
    if fence_match:
        text = fence_match.group(1).strip()

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = text.find('{')
    end = text.rfind('}')
    if start != -1 and end != -1 and end > start:
        try:
            parsed = json.loads(text[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    raise LLMUnavailableError(
        'El modelo de lenguaje devolvió una respuesta estructurada inválida.',
        code='llm_invalid_json',
    )


class NvidiaLLMClient:
    """Wrapper minimalista y auditable sobre OpenAI SDK para NVIDIA NIM."""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        router_model: str | None = None,
        timeout: float | None = None,
    ):
        self.api_key = (api_key if api_key is not None else getattr(settings, 'NVIDIA_API_KEY', '')).strip()
        self.base_url = (base_url if base_url is not None else getattr(settings, 'NVIDIA_BASE_URL', 'https://integrate.api.nvidia.com/v1')).strip()
        self.model = (model if model is not None else getattr(settings, 'NVIDIA_MODEL', 'nvidia/nemotron-3.5-lightning-30b-a3b')).strip()
        self.router_model = (
            router_model
            if router_model is not None
            else getattr(settings, 'NVIDIA_ROUTER_MODEL', self.model)
        ).strip() or self.model
        self.timeout = float(timeout if timeout is not None else getattr(settings, 'AGENT_LLM_TIMEOUT_SECONDS', 45.0))
        self._client: OpenAI | None = None

    @property
    def is_configured(self) -> bool:
        return bool(self.api_key) and not self.api_key.startswith('nvapi-replace-')

    def _get_client(self) -> OpenAI:
        if not self.is_configured:
            raise LLMUnavailableError(
                'NVIDIA_API_KEY no está configurada en backend/.env. Configura una clave válida de NVIDIA NIM.',
                code='llm_not_configured',
            )
        if self._client is None:
            self._client = OpenAI(
                base_url=self.base_url,
                api_key=self.api_key,
                timeout=self.timeout,
            )
        return self._client

    def _create_completion(self, *, model: str, messages: list[dict[str, Any]], **kwargs):
        client = self._get_client()
        started = time.perf_counter()
        # Nemotron 3.5 responde mucho más rápido y sin cadenas largas con reasoning_effort='none'.
        call_kwargs = dict(kwargs)
        if 'nvidia/nemotron' in model.lower() and 'reasoning_effort' not in call_kwargs:
            call_kwargs['reasoning_effort'] = 'none'

        try:
            response = client.chat.completions.create(model=model, messages=messages, **call_kwargs)
        except APIError as exc:
            # Respaldo si el endpoint/proveedor alternativo no soporta reasoning_effort
            if 'reasoning_effort' in call_kwargs and 'reasoning_effort' in str(exc).lower():
                call_kwargs.pop('reasoning_effort', None)
                response = client.chat.completions.create(model=model, messages=messages, **call_kwargs)
            else:
                raise
        except AuthenticationError as exc:
            raise LLMUnavailableError(
                'La clave NVIDIA_API_KEY fue rechazada por el proveedor LLM.',
                code='llm_auth_error',
            ) from exc
        except RateLimitError as exc:
            raise LLMUnavailableError(
                'El servicio LLM alcanzó su límite temporal de solicitudes. Intenta nuevamente en unos segundos.',
                code='llm_rate_limit',
            ) from exc
        except (APITimeoutError, APIConnectionError) as exc:
            raise LLMUnavailableError(
                'No fue posible conectar con el servicio LLM dentro del tiempo límite configurado.',
                code='llm_connection_error',
            ) from exc
        except Exception as exc:
            raise LLMUnavailableError(
                f'Error inesperado al invocar el proveedor LLM ({type(exc).__name__}).',
                code='llm_error',
            ) from exc

        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        return response, elapsed_ms

    def complete_json(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        temperature: float = 0.0,
        max_tokens: int = 512,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        target_model = model or self.router_model
        try:
            response, elapsed_ms = self._create_completion(
                model=target_model,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )
        except APIError as exc:
            raise LLMUnavailableError(
                f'El proveedor LLM devolvió un error en la etapa de enrutamiento ({exc.status_code or "APIError"}).',
                code='llm_api_error',
            ) from exc

        content = response.choices[0].message.content or ''
        parsed = _extract_json_object(content)
        meta = {'model': target_model, 'duration_ms': elapsed_ms}
        return parsed, meta

    def complete_with_tools(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        model: str | None = None,
        temperature: float = 0.1,
        max_tokens: int = 700,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        target_model = model or self.model
        try:
            response, elapsed_ms = self._create_completion(
                model=target_model,
                messages=messages,
                tools=tools,
                tool_choice='auto',
                temperature=temperature,
                max_tokens=max_tokens,
            )
        except APIError as exc:
            raise LLMUnavailableError(
                f'El proveedor LLM devolvió un error durante la selección de herramientas ({exc.status_code or "APIError"}).',
                code='llm_api_error',
            ) from exc

        msg = response.choices[0].message
        parsed_tool_calls = []
        for tc in msg.tool_calls or []:
            raw_args = tc.function.arguments or '{}'
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            except json.JSONDecodeError:
                args = {'_raw': raw_args}
            parsed_tool_calls.append({
                'id': tc.id,
                'name': tc.function.name,
                'arguments': args,
            })

        result = {
            'content': (msg.content or '').strip(),
            'tool_calls': parsed_tool_calls,
        }
        meta = {'model': target_model, 'duration_ms': elapsed_ms}
        return result, meta

    def complete_text(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 900,
    ) -> tuple[str, dict[str, Any]]:
        target_model = model or self.model
        try:
            response, elapsed_ms = self._create_completion(
                model=target_model,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
            )
        except APIError as exc:
            raise LLMUnavailableError(
                f'El proveedor LLM devolvió un error durante la síntesis final ({exc.status_code or "APIError"}).',
                code='llm_api_error',
            ) from exc

        content = (response.choices[0].message.content or '').strip()
        content = re.sub(r'<think>.*?</think>', '', content, flags=re.DOTALL).strip()
        meta = {'model': target_model, 'duration_ms': elapsed_ms}
        return content, meta

    def stream_text(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 900,
    ):
        """Genera chunks de texto en tiempo real desde NVIDIA NIM (SSE streaming)."""
        target_model = model or self.model
        client = self._get_client()
        started = time.perf_counter()
        call_kwargs: dict[str, Any] = {
            'temperature': temperature,
            'max_tokens': max_tokens,
            'stream': True,
        }
        if 'nvidia/nemotron' in target_model.lower():
            call_kwargs['reasoning_effort'] = 'none'

        try:
            try:
                stream = client.chat.completions.create(model=target_model, messages=messages, **call_kwargs)
            except APIError as exc:
                if 'reasoning_effort' in call_kwargs and 'reasoning_effort' in str(exc).lower():
                    call_kwargs.pop('reasoning_effort', None)
                    stream = client.chat.completions.create(model=target_model, messages=messages, **call_kwargs)
                else:
                    raise

            in_think = False
            parts: list[str] = []
            for chunk in stream:
                if not chunk.choices:
                    continue
                delta = getattr(chunk.choices[0], 'delta', None)
                piece = getattr(delta, 'content', None) if delta is not None else None
                if not piece:
                    continue
                if '<think>' in piece:
                    in_think = True
                    piece = piece.split('<think>', 1)[0]
                if '</think>' in piece:
                    in_think = False
                    piece = piece.split('</think>', 1)[1]
                if in_think or not piece:
                    continue
                parts.append(piece)
                yield {'type': 'delta', 'text': piece}

            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            full_text = re.sub(r'<think>.*?</think>', '', ''.join(parts), flags=re.DOTALL).strip()
            yield {
                'type': 'stream_end',
                'text': full_text,
                'meta': {'model': target_model, 'duration_ms': elapsed_ms},
            }
        except AuthenticationError as exc:
            raise LLMUnavailableError('La clave NVIDIA_API_KEY fue rechazada por el proveedor LLM.', code='llm_auth_error') from exc
        except RateLimitError as exc:
            raise LLMUnavailableError('El servicio LLM alcanzó su límite temporal de solicitudes.', code='llm_rate_limit') from exc
        except (APITimeoutError, APIConnectionError) as exc:
            raise LLMUnavailableError('No fue posible conectar con el servicio LLM dentro del tiempo límite.', code='llm_connection_error') from exc
        except LLMUnavailableError:
            raise
        except Exception as exc:
            raise LLMUnavailableError(f'Error durante el streaming LLM ({type(exc).__name__}).', code='llm_error') from exc
