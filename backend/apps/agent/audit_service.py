"""Servicio de auditoría tolerante para CU-25 (lectura, filtrado y sanitización de trazas)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from backend.apps.agent.logger import get_agent_log_path

SECRET_PATTERN = re.compile(r'(nvapi-[A-Za-z0-9_\-]+|sk-[A-Za-z0-9_\-]+|Bearer\s+[A-Za-z0-9._\-]+)', re.IGNORECASE)
MAX_LOG_READ_BYTES = 4 * 1024 * 1024


def _redact_value(value: Any) -> Any:
    if isinstance(value, str):
        return SECRET_PATTERN.sub('[REDACTED]', value)
    if isinstance(value, list):
        return [_redact_value(item) for item in value]
    if isinstance(value, dict):
        return {k: _redact_value(v) for k, v in value.items()}
    return value


def query_agent_logs(
    *,
    limit: int = 15,
    route: str | None = None,
    status: str | None = None,
    run_id: str | None = None,
    log_path: Path | None = None,
) -> dict[str, Any]:
    """Lee trazas JSONL tolerando líneas truncadas o corruptas y aplicando filtros."""
    path = log_path or get_agent_log_path()
    safe_limit = max(1, min(int(limit or 15), 50))

    if not path.is_file():
        return {'count': 0, 'logs': [], 'warnings': []}

    warnings: list[str] = []
    malformed = 0
    records: list[dict[str, Any]] = []

    try:
        size = path.stat().st_size
        with path.open('rb') as fh:
            if size > MAX_LOG_READ_BYTES:
                fh.seek(size - MAX_LOG_READ_BYTES)
                fh.readline()  # descartar línea potencialmente cortada al inicio
                warnings.append('log_truncated_to_recent_window')
            raw_lines = fh.read().decode('utf-8', errors='replace').splitlines()
    except OSError as exc:
        raise RuntimeError(f'No se pudo leer el registro de auditoría: {type(exc).__name__}') from exc

    for raw_line in reversed(raw_lines):
        line = raw_line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
            if not isinstance(item, dict):
                malformed += 1
                continue
        except json.JSONDecodeError:
            malformed += 1
            continue

        if run_id and item.get('run_id') != run_id:
            continue
        if route and item.get('route') != route:
            continue
        if status and item.get('final_status') != status:
            continue

        records.append(_redact_value(item))
        if len(records) >= safe_limit:
            break

    if malformed > 0:
        warnings.append(f'ignored_malformed_lines:{malformed}')

    return {
        'count': len(records),
        'logs': records,
        'warnings': warnings,
    }
