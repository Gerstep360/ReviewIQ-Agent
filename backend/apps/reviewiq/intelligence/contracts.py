"""Contratos, constantes, DTOs y errores de dominio para inteligencia comercial."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from django.conf import settings

from backend.apps.reviewiq.dimensions import DIMENSION_KEYS, DIMENSION_VERSION

SCHEMA_VERSION = '1.0'
METHODOLOGY_VERSION = 'analytics-v1'
VALID_DIMENSIONS = tuple(DIMENSION_KEYS)
VALID_DATE_BASES = ('publication', 'capture')
VALID_GRANULARITIES = ('week', 'month')

DIMENSION_LABELS = {
    'atencion_cliente': 'Atención al Cliente',
    'envio_logistica': 'Envío y Logística',
    'calidad_producto': 'Calidad de Producto/Servicio',
    'precio_valor': 'Precio y Valor',
    'ux_bugs': 'Estabilidad y UX/Bugs',
}


def analytics_config() -> dict[str, Any]:
    return {
        'max_entities': int(getattr(settings, 'ANALYTICS_MAX_ENTITIES', 4)),
        'max_reviews_per_entity': int(getattr(settings, 'ANALYTICS_MAX_REVIEWS_PER_ENTITY', 1000)),
        'max_reviews_total': int(getattr(settings, 'ANALYTICS_MAX_REVIEWS_TOTAL', 4000)),
        'max_groups': int(getattr(settings, 'ANALYTICS_MAX_GROUPS', 8)),
        'min_reviews': int(getattr(settings, 'ANALYTICS_MIN_REVIEWS', 30)),
        'min_dimension_mentions': int(getattr(settings, 'ANALYTICS_MIN_DIMENSION_MENTIONS', 10)),
        'max_days': int(getattr(settings, 'ANALYTICS_MAX_DAYS', 366)),
        'sample_seed': int(getattr(settings, 'ANALYTICS_SAMPLE_SEED', 42)),
        'cluster_distance': float(getattr(settings, 'ANALYTICS_CLUSTER_DISTANCE', 0.45)),
        'max_examples': int(getattr(settings, 'ANALYTICS_MAX_EXAMPLES', 3)),
        'max_excerpt_chars': int(getattr(settings, 'ANALYTICS_MAX_EXCERPT_CHARS', 240)),
        'max_evolution_points': int(getattr(settings, 'ANALYTICS_MAX_EVOLUTION_POINTS', 60)),
    }


class IntelligenceDomainError(ValueError):
    """Error controlado de validación o resolución de entidades en inteligencia comercial."""

    def __init__(self, message: str, code: str = 'invalid_query', details: dict[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.details = details or {}


@dataclass(frozen=True)
class ReviewRecord:
    review_id: str
    entity_id: str
    entity_name: str
    entity_category: str
    entity_source: str
    text: str
    source_stars: int | None
    predicted_stars: int
    confidence: float
    sentiment: str
    scores: dict[str, float]
    dimensions_detected: tuple[str, ...]
    model_id: str | None
    dimension_version: str | None
    published_at: datetime | None
    captured_at: datetime


def build_analytics_envelope(
    *,
    kind: str,
    status: str,
    filters: dict[str, Any],
    provenance: dict[str, Any],
    quality: dict[str, Any],
    data: dict[str, Any],
) -> dict[str, Any]:
    return {
        'schema_version': SCHEMA_VERSION,
        'kind': kind,
        'status': status,
        'filters': filters,
        'provenance': {
            'methodology_version': METHODOLOGY_VERSION,
            'dimension_version': provenance.get('dimension_version') or DIMENSION_VERSION,
            **provenance,
        },
        'quality': quality,
        'data': data,
    }
