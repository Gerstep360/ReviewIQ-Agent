"""Funciones puras de agregación y semáforo analítico común (analytics-v1)."""

from __future__ import annotations

from statistics import mean
from typing import Any

from backend.apps.reviewiq.intelligence.contracts import (
    DIMENSION_LABELS,
    ReviewRecord,
    VALID_DIMENSIONS,
    analytics_config,
)


def badge_from_score(score_100: float | None) -> str:
    if score_100 is None:
        return 'gris'
    if score_100 >= 75.0:
        return 'verde'
    if score_100 >= 45.0:
        return 'amarillo'
    return 'rojo'


def summarize_dimension(
    rows: list[ReviewRecord],
    dim: str,
    *,
    min_mentions: int | None = None,
) -> dict[str, Any]:
    """Calcula métricas analíticas por dimensión diferenciando ausencia (None) de neutralidad (50.0)."""
    threshold = min_mentions if min_mentions is not None else analytics_config()['min_dimension_mentions']
    mentioned = [r for r in rows if dim in r.dimensions_detected]
    negatives = [r for r in mentioned if r.scores.get(dim, 0.0) < 0.0]
    n = len(rows)
    m = len(mentioned)
    score_100 = round(50.0 * (1.0 + mean(r.scores.get(dim, 0.0) for r in mentioned)), 1) if m > 0 else None

    return {
        'dimension': dim,
        'label': DIMENSION_LABELS.get(dim, dim),
        'mentions': m,
        'negative_count': len(negatives),
        'score_100': score_100,
        'badge': badge_from_score(score_100),
        'negative_rate_pct': round(100.0 * len(negatives) / m, 1) if m > 0 else None,
        'complaint_share_pct': round(100.0 * len(negatives) / n, 1) if n > 0 else None,
        'severity': round(mean(abs(r.scores.get(dim, 0.0)) for r in negatives), 3) if negatives else None,
        'low_sample': m < threshold,
    }


def summarize_entity(
    rows: list[ReviewRecord],
    *,
    dimensions: list[str] | None = None,
    min_reviews: int | None = None,
    min_mentions: int | None = None,
) -> dict[str, Any]:
    cfg = analytics_config()
    dims = dimensions or list(VALID_DIMENSIONS)
    min_rev = min_reviews if min_reviews is not None else cfg['min_reviews']
    n = len(rows)

    star_counts = {str(s): 0 for s in range(1, 6)}
    for r in rows:
        key = str(r.predicted_stars)
        if key in star_counts:
            star_counts[key] += 1

    star_distribution = {
        str(s): {
            'count': star_counts[str(s)],
            'pct': round(100.0 * star_counts[str(s)] / n, 1) if n > 0 else None,
        }
        for s in range(1, 6)
    }

    source_stars_vals = [r.source_stars for r in rows if r.source_stars is not None]
    negative_total = sum(1 for r in rows if r.predicted_stars in (1, 2))

    dim_summaries = [summarize_dimension(rows, d, min_mentions=min_mentions) for d in dims]

    return {
        'n_used': n,
        'low_sample': n < min_rev,
        'avg_predicted_stars': round(mean(r.predicted_stars for r in rows), 2) if n > 0 else None,
        'avg_source_stars': round(mean(source_stars_vals), 2) if source_stars_vals else None,
        'negative_count': negative_total,
        'negative_rate_pct': round(100.0 * negative_total / n, 1) if n > 0 else None,
        'star_distribution': star_distribution,
        'dimensions': dim_summaries,
    }
