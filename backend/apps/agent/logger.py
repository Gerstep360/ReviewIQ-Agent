"""Registro estructurado (logging) reproducible para ejecuciones de ReviewIQ-Agent."""

from __future__ import annotations

import json
import logging
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from django.conf import settings

logger = logging.getLogger('reviewiq.agent')


def get_agent_log_path() -> Path:
    path = Path(getattr(settings, 'AGENT_LOG_FILE', settings.BASE_DIR / 'logs' / 'agent_runs.jsonl'))
    if not path.is_absolute():
        path = settings.BASE_DIR / path
    return path


class AgentTrace:
    """Acumula la traza completa de una ejecución del agente y la persiste en JSONL."""

    def __init__(self, input_message: str, max_tool_calls: int):
        self._started = time.perf_counter()
        self.run_id = f'run-{uuid.uuid4().hex[:12]}'
        self.timestamp_utc = datetime.now(timezone.utc).isoformat()
        self.input_message = input_message
        self.max_tool_calls = max_tool_calls
        self.route: str | None = None
        self.decision_reason: str = ''
        self.patterns_activated: list[str] = []
        self.llm_calls: list[dict[str, Any]] = []
        self.tool_calls: list[dict[str, Any]] = []
        self.errors: list[dict[str, Any]] = []
        self.analytics_meta: dict[str, Any] | None = None
        self.final_status: str = 'in_progress'

    def add_pattern(self, pattern_name: str) -> None:
        if pattern_name not in self.patterns_activated:
            self.patterns_activated.append(pattern_name)

    def record_llm_call(self, step: str, model: str, duration_ms: float, summary: str = '') -> None:
        self.llm_calls.append({
            'step': step,
            'model': model,
            'duration_ms': round(float(duration_ms), 2),
            'summary': summary,
        })

    def record_tool_call(
        self,
        *,
        name: str,
        arguments: dict[str, Any],
        status: str,
        duration_ms: float,
        result: dict[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        self.tool_calls.append({
            'step': len(self.tool_calls) + 1,
            'tool': name,
            'arguments': arguments,
            'status': status,
            'duration_ms': round(float(duration_ms), 2),
            'result': result,
            'error': error,
        })

    def record_error(self, stage: str, code: str, message: str) -> None:
        self.errors.append({
            'stage': stage,
            'code': code,
            'message': message,
        })

    def record_analytics_meta(self, analytics: dict[str, Any] | None) -> None:
        if not isinstance(analytics, dict):
            return
        prov = analytics.get('provenance') or {}
        qual = analytics.get('quality') or {}
        self.analytics_meta = {
            'kind': analytics.get('kind'),
            'status': analytics.get('status'),
            'model_id': prov.get('model_id'),
            'dimension_version': prov.get('dimension_version'),
            'sample_hash': prov.get('sample_hash'),
            'n_used': qual.get('n_used'),
            'n_eligible': qual.get('n_eligible'),
            'n_total': qual.get('n_total'),
        }

    def finalize(self, status: str, persist: bool = True) -> dict[str, Any]:
        self.final_status = status
        total_ms = round((time.perf_counter() - self._started) * 1000, 2)
        payload = {
            'run_id': self.run_id,
            'timestamp_utc': self.timestamp_utc,
            'input_message': self.input_message,
            'route': self.route,
            'decision_reason': self.decision_reason,
            'patterns_activated': self.patterns_activated,
            'llm_calls': self.llm_calls,
            'tool_calls': self.tool_calls,
            'tool_calls_count': len(self.tool_calls),
            'max_tool_calls': self.max_tool_calls,
            'errors': self.errors,
            'analytics_meta': self.analytics_meta,
            'final_status': self.final_status,
            'total_ms': total_ms,
        }

        logger.info(
            'agent_run run_id=%s status=%s route=%s tools=%d/%d errors=%d total_ms=%.2f',
            self.run_id,
            self.final_status,
            self.route,
            len(self.tool_calls),
            self.max_tool_calls,
            len(self.errors),
            total_ms,
        )

        if persist:
            try:
                log_path = get_agent_log_path()
                log_path.parent.mkdir(parents=True, exist_ok=True)
                with log_path.open('a', encoding='utf-8') as handle:
                    handle.write(json.dumps(payload, ensure_ascii=False) + '\n')
            except Exception as exc:
                logger.warning('No se pudo persistir el log del agente: %s', type(exc).__name__)

        return payload


def read_recent_logs(limit: int = 20) -> list[dict[str, Any]]:
    """Lee las últimas ejecuciones registradas en el archivo JSONL."""
    log_path = get_agent_log_path()
    if not log_path.is_file():
        return []

    records: list[dict[str, Any]] = []
    try:
        lines = log_path.read_text(encoding='utf-8').splitlines()
        for line in reversed(lines):
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
            if len(records) >= limit:
                break
    except Exception:
        return []
    return records
