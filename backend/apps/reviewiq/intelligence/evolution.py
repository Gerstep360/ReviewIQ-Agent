"""Servicio de dominio CU-29: Evaluar evolución temporal de la reputación (week / month)."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any

from backend.apps.reviewiq.intelligence.aggregation import summarize_entity
from backend.apps.reviewiq.intelligence.contracts import (
    IntelligenceDomainError,
    VALID_GRANULARITIES,
    analytics_config,
    build_analytics_envelope,
)
from backend.apps.reviewiq.intelligence.provenance import utc_now_iso
from backend.apps.reviewiq.intelligence.repository import (
    load_comparable_rows,
    parse_date_range,
    resolve_entities,
    validate_dimensions_param,
)


def _month_start(d: date) -> date:
    return date(d.year, d.month, 1)


def _next_month(d: date) -> date:
    if d.month == 12:
        return date(d.year + 1, 1, 1)
    return date(d.year, d.month + 1, 1)


def _week_start(d: date) -> date:
    # Semana ISO inicia en lunes (weekday() == 0)
    return d - timedelta(days=d.weekday())


def _generate_calendar_periods(start_d: date, end_d: date, granularity: str, max_points: int) -> list[tuple[date, date, bool]]:
    today_utc = datetime.now(timezone.utc).date()
    periods: list[tuple[date, date, bool]] = []

    if granularity == 'month':
        cur = _month_start(start_d)
        while cur < end_d:
            nxt = _next_month(cur)
            is_partial = (cur < start_d) or (nxt > end_d) or (cur <= today_utc < nxt)
            periods.append((cur, nxt, is_partial))
            cur = nxt
    else:
        cur = _week_start(start_d)
        while cur < end_d:
            nxt = cur + timedelta(days=7)
            is_partial = (cur < start_d) or (nxt > end_d) or (cur <= today_utc < nxt)
            periods.append((cur, nxt, is_partial))
            cur = nxt

    if len(periods) > max_points:
        raise IntelligenceDomainError(
            f'El intervalo genera {len(periods)} periodos y supera el máximo permitido de {max_points}. '
            'Use granularidad mensual o reduzca el rango de fechas.',
            code='too_many_periods',
        )
    return periods


def delta_between(first: dict[str, Any] | None, last: dict[str, Any] | None, key: str, digits: int = 2) -> float | None:
    if first is None or last is None:
        return None
    a, b = first.get(key), last.get(key)
    if a is None or b is None:
        return None
    return round(float(b) - float(a), digits)


def get_reputation_evolution(
    entity_identifier: str,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
    granularity: str = 'month',
    dimensions: list[str] | None = None,
    date_basis: str = 'publication',
    allow_legacy_fallback: bool = False,
) -> dict[str, Any]:
    cfg = analytics_config()
    gran = (granularity or 'month').strip().lower()
    if gran not in VALID_GRANULARITIES:
        raise IntelligenceDomainError(
            f"Granularidad inválida '{gran}'. Permitidas: 'week' o 'month'.",
            code='invalid_granularity',
        )

    dims = validate_dimensions_param(dimensions)
    start_d, end_d, basis = parse_date_range(start_date, end_date, date_basis=date_basis)
    periods_def = _generate_calendar_periods(start_d, end_d, gran, cfg['max_evolution_points'])
    entity = resolve_entities([entity_identifier], min_count=1, max_count=1)[0]

    cohort = load_comparable_rows(
        [entity],
        start_date=start_d,
        end_date=end_d,
        date_basis=basis,
        stratify_by_month=True,
        allow_legacy_fallback=allow_legacy_fallback,
    )

    records = cohort.records_by_entity[str(entity.id)]

    # Agrupar DTOs por periodo calendario en UTC (nunca usar fecha_analisis)
    by_period: dict[date, list] = {p_start: [] for p_start, _, _ in periods_def}
    for rec in records:
        ref_dt = rec.published_at if basis == 'publication' else rec.captured_at
        if ref_dt is None:
            continue
        if ref_dt.tzinfo is None:
            ref_dt = ref_dt.replace(tzinfo=timezone.utc)
        d_utc = ref_dt.astimezone(timezone.utc).date()
        bucket = _month_start(d_utc) if gran == 'month' else _week_start(d_utc)
        if bucket in by_period:
            by_period[bucket].append(rec)

    periods_out: list[dict[str, Any]] = []
    valid_complete_periods: list[dict[str, Any]] = []

    for p_start, p_end, is_partial in periods_def:
        p_recs = by_period[p_start]
        n_p = len(p_recs)
        if n_p == 0:
            item = {
                'period_start': p_start.isoformat(),
                'period_end_exclusive': p_end.isoformat(),
                'label': p_start.strftime('%Y-%m') if gran == 'month' else p_start.isoformat(),
                'is_partial': is_partial,
                'n_used': 0,
                'avg_predicted_stars': None,
                'avg_source_stars': None,
                'negative_rate_pct': None,
                'dimensions': [
                    {
                        'dimension': d,
                        'mentions': 0,
                        'negative_count': 0,
                        'score_100': None,
                        'badge': 'gris',
                        'negative_rate_pct': None,
                        'complaint_share_pct': None,
                        'severity': None,
                        'low_sample': True,
                    }
                    for d in dims
                ],
                'quality': 'empty',
            }
        else:
            summary = summarize_entity(p_recs, dimensions=dims)
            qual = 'partial_period' if is_partial else ('low_sample' if summary['low_sample'] else 'ok')
            item = {
                'period_start': p_start.isoformat(),
                'period_end_exclusive': p_end.isoformat(),
                'label': p_start.strftime('%Y-%m') if gran == 'month' else p_start.isoformat(),
                'is_partial': is_partial,
                'n_used': n_p,
                'avg_predicted_stars': summary['avg_predicted_stars'],
                'avg_source_stars': summary['avg_source_stars'],
                'negative_rate_pct': summary['negative_rate_pct'],
                'dimensions': summary['dimensions'],
                'quality': qual,
            }
            if not is_partial and not summary['low_sample']:
                valid_complete_periods.append(item)
        periods_out.append(item)

    warnings = list(cohort.warnings)
    if any(p['is_partial'] for p in periods_out):
        warnings.append('partial_periods_present')
    if any(p['n_used'] == 0 for p in periods_out):
        warnings.append('empty_periods_present')

    if len(valid_complete_periods) >= 2:
        first_p = valid_complete_periods[0]
        last_p = valid_complete_periods[-1]
        dim_changes = []
        first_dims = {d['dimension']: d for d in first_p['dimensions']}
        last_dims = {d['dimension']: d for d in last_p['dimensions']}
        for d in dims:
            fd, ld = first_dims[d], last_dims[d]
            if not fd['low_sample'] and not ld['low_sample']:
                dim_changes.append({
                    'dimension': d,
                    'complaint_share_delta_pp': delta_between(fd, ld, 'complaint_share_pct', 1),
                    'score_100_delta_pp': delta_between(fd, ld, 'score_100', 1),
                })
        change = {
            'comparable': True,
            'from_period': first_p['period_start'],
            'to_period': last_p['period_start'],
            'from_n_used': first_p['n_used'],
            'to_n_used': last_p['n_used'],
            'avg_predicted_stars_delta': delta_between(first_p, last_p, 'avg_predicted_stars', 2),
            'negative_rate_delta_pp': delta_between(first_p, last_p, 'negative_rate_pct', 1),
            'dimension_changes': dim_changes,
        }
    else:
        warnings.append('insufficient_complete_periods_for_delta')
        change = {
            'comparable': False,
            'from_period': None,
            'to_period': None,
            'from_n_used': None,
            'to_n_used': None,
            'avg_predicted_stars_delta': None,
            'negative_rate_delta_pp': None,
            'dimension_changes': [],
        }

    if cohort.n_used == 0:
        status = 'insufficient_data'
    elif not change['comparable'] or any(
        w.startswith(('unknown_model_version', 'incompatible_cohort', 'date_missing')) for w in warnings
    ):
        status = 'partial_data'
    else:
        status = 'ok'

    return build_analytics_envelope(
        kind='evolution',
        status=status,
        filters={
            'entity_ids': [str(entity.id)],
            'start_date': start_d.isoformat(),
            'end_date': end_d.isoformat(),
            'granularity': gran,
            'date_basis': basis,
            'dimensions': dims,
            'timezone': 'UTC',
        },
        provenance={
            'model_id': cohort.selected_model_id,
            'dimension_version': cohort.selected_dimension_version,
            'sample_hash': cohort.sample_hash,
            'sample_seed': cfg['sample_seed'],
            'generated_at': utc_now_iso(),
        },
        quality={
            'n_total': cohort.n_total,
            'n_eligible': cohort.n_eligible,
            'n_used': cohort.n_used,
            'coverage': round(cohort.n_eligible / cohort.n_total, 4) if cohort.n_total > 0 else 0.0,
            'date_missing_count': cohort.date_missing_count,
            'excluded_legacy_count': cohort.excluded_legacy_count,
            'excluded_other_cohort_count': cohort.excluded_other_cohort_count,
            'warnings': warnings,
        },
        data={
            'entity': {
                'id': str(entity.id),
                'nombre': entity.nombre,
                'categoria': entity.categoria,
                'categoria_label': entity.get_categoria_display(),
            },
            'granularity': gran,
            'periods': periods_out,
            'change': change,
            'notice': (
                'Serie descriptiva basada en la muestra disponible; los periodos sin datos muestran null '
                '(sin interpolación) y no constituyen predicción causal ni pronóstico futuro.'
            ),
        },
    )
