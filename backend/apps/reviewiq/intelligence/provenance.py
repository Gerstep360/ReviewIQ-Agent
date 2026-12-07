"""Procedencia, muestreo determinista, huella reproducible y sanitización de extractos."""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from typing import Iterable

from backend.api.service import model_service
from backend.apps.reviewiq.intelligence.contracts import ReviewRecord

EMAIL_RE = re.compile(r'\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b')
PHONE_RE = re.compile(r'\b(?:\+?\d{1,3}[\s\-]?)?(?:\d[\s\-]?){7,12}\b')
CONTROL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')


def get_active_model_id() -> str | None:
    if model_service.model_id:
        return model_service.model_id
    try:
        predictor = model_service.require_predictor()
        return predictor.manifest.get('model_id')
    except Exception:
        return None


def compute_sample_hash(review_ids: Iterable[str]) -> str:
    ordered = sorted(str(rid) for rid in review_ids)
    payload = '\n'.join(ordered).encode('utf-8')
    return hashlib.sha256(payload).hexdigest()


def _stable_rank(review_id: str, seed: int) -> str:
    return hashlib.sha256(f'{seed}:{review_id}'.encode('utf-8')).hexdigest()


def deterministic_sample(
    records: list[ReviewRecord],
    max_items: int,
    *,
    seed: int = 42,
    stratify_by_month: bool = False,
) -> tuple[list[ReviewRecord], bool]:
    """Selección determinista independiente del orden de entrada en BD."""
    if len(records) <= max_items:
        ordered = sorted(records, key=lambda r: r.review_id)
        return ordered, False

    if not stratify_by_month:
        ranked = sorted(records, key=lambda r: (_stable_rank(r.review_id, seed), r.review_id))
        return sorted(ranked[:max_items], key=lambda r: r.review_id), True

    buckets: dict[str, list[ReviewRecord]] = {}
    for rec in records:
        dt = rec.published_at or rec.captured_at
        key = dt.strftime('%Y-%m') if dt else 'unknown'
        buckets.setdefault(key, []).append(rec)

    sorted_keys = sorted(buckets)
    per_bucket = max(1, max_items // max(1, len(sorted_keys)))
    selected: list[ReviewRecord] = []
    leftovers: list[ReviewRecord] = []

    for key in sorted_keys:
        ranked = sorted(buckets[key], key=lambda r: (_stable_rank(r.review_id, seed), r.review_id))
        selected.extend(ranked[:per_bucket])
        leftovers.extend(ranked[per_bucket:])

    if len(selected) < max_items and leftovers:
        remaining = max_items - len(selected)
        leftovers_ranked = sorted(leftovers, key=lambda r: (_stable_rank(r.review_id, seed), r.review_id))
        selected.extend(leftovers_ranked[:remaining])

    return sorted(selected[:max_items], key=lambda r: r.review_id), True


def sanitize_excerpt(text: str, max_chars: int = 240) -> str:
    cleaned = CONTROL_RE.sub(' ', text or '').strip()
    cleaned = EMAIL_RE.sub('[correo]', cleaned)
    cleaned = PHONE_RE.sub('[teléfono]', cleaned)
    cleaned = ' '.join(cleaned.split())
    if len(cleaned) > max_chars:
        return cleaned[:max_chars - 1].rstrip() + '…'
    return cleaned


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()
