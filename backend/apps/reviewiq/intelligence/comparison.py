"""Servicio de dominio CU-26: Comparar reputación entre competidores (2 a 4 entidades)."""

from __future__ import annotations

from typing import Any

from backend.apps.reviewiq.intelligence.aggregation import summarize_entity
from backend.apps.reviewiq.intelligence.contracts import (
    DIMENSION_LABELS,
    analytics_config,
    build_analytics_envelope,
)
from backend.apps.reviewiq.intelligence.provenance import sanitize_excerpt, utc_now_iso
from backend.apps.reviewiq.intelligence.repository import (
    load_comparable_rows,
    parse_date_range,
    resolve_entities,
    validate_dimensions_param,
)


def compare_entities(
    entity_identifiers: list[str],
    *,
    start_date: str | None = None,
    end_date: str | None = None,
    dimensions: list[str] | None = None,
    date_basis: str = 'publication',
    allow_legacy_fallback: bool = False,
) -> dict[str, Any]:
    cfg = analytics_config()
    dims = validate_dimensions_param(dimensions)
    start_d, end_d, basis = parse_date_range(start_date, end_date, date_basis=date_basis)
    entities = resolve_entities(entity_identifiers, min_count=2, max_count=cfg['max_entities'])

    cohort = load_comparable_rows(
        entities,
        start_date=start_d,
        end_date=end_d,
        date_basis=basis,
        allow_legacy_fallback=allow_legacy_fallback,
    )

    comparability_notes: list[str] = []
    categories = {e.categoria for e in entities}
    sources = {e.tipo_fuente for e in entities}
    if len(categories) > 1:
        comparability_notes.append(
            'Las entidades pertenecen a categorías distintas; interprete las brechas considerando la heterogeneidad del sector.'
        )
    if len(sources) > 1:
        comparability_notes.append(
            'Las entidades provienen de fuentes distintas (ej. Google Play vs. ingreso manual); no asuma equivalencia estadística.'
        )

    entity_summaries: list[dict[str, Any]] = []
    evidence: list[dict[str, Any]] = []

    for ent in entities:
        eid = str(ent.id)
        recs = cohort.records_by_entity[eid]
        summary = summarize_entity(recs, dimensions=dims)
        counts = cohort.per_entity_counts[eid]
        entity_summaries.append({
            'id': eid,
            'nombre': ent.nombre,
            'categoria': ent.categoria,
            'categoria_label': ent.get_categoria_display(),
            'fuente': ent.tipo_fuente,
            'counts': counts,
            'metrics': summary,
        })

        # Ejemplos reales acotados y ordenados determinísticamente (mezcla representativa por estrellas)
        ordered_examples = sorted(recs, key=lambda r: (r.predicted_stars, r.review_id))
        if len(ordered_examples) > cfg['max_examples']:
            step = max(1, len(ordered_examples) // cfg['max_examples'])
            picked = ordered_examples[::step][:cfg['max_examples']]
        else:
            picked = ordered_examples[:cfg['max_examples']]

        for r in picked:
            evidence.append({
                'review_id': r.review_id,
                'entity_id': eid,
                'entity_name': ent.nombre,
                'predicted_stars': r.predicted_stars,
                'source_stars': r.source_stars,
                'dimensions_detected': list(r.dimensions_detected),
                'excerpt': sanitize_excerpt(r.text, cfg['max_excerpt_chars']),
            })

    # Diferencias por pares (puntos porcentuales para tasas/scores y estrellas para medias)
    differences: list[dict[str, Any]] = []
    for i in range(len(entity_summaries)):
        for j in range(i + 1, len(entity_summaries)):
            ea = entity_summaries[i]
            eb = entity_summaries[j]
            ma, mb = ea['metrics'], eb['metrics']
            both_enough = (not ma['low_sample']) and (not mb['low_sample'])

            if ma['avg_predicted_stars'] is not None and mb['avg_predicted_stars'] is not None:
                differences.append({
                    'entity_a_id': ea['id'],
                    'entity_a_name': ea['nombre'],
                    'entity_b_id': eb['id'],
                    'entity_b_name': eb['nombre'],
                    'dimension': 'global',
                    'dimension_label': 'Promedio general',
                    'metric': 'avg_predicted_stars',
                    'unit': 'estrellas',
                    'value_a': ma['avg_predicted_stars'],
                    'value_b': mb['avg_predicted_stars'],
                    'delta_a_minus_b': round(ma['avg_predicted_stars'] - mb['avg_predicted_stars'], 2),
                    'comparable_sample': both_enough,
                })

            dims_a = {d['dimension']: d for d in ma['dimensions']}
            dims_b = {d['dimension']: d for d in mb['dimensions']}
            for dim in dims:
                da, db = dims_a[dim], dims_b[dim]
                va, vb = da['complaint_share_pct'], db['complaint_share_pct']
                if va is not None and vb is not None:
                    differences.append({
                        'entity_a_id': ea['id'],
                        'entity_a_name': ea['nombre'],
                        'entity_b_id': eb['id'],
                        'entity_b_name': eb['nombre'],
                        'dimension': dim,
                        'dimension_label': DIMENSION_LABELS.get(dim, dim),
                        'metric': 'complaint_share_pct',
                        'unit': 'pp',
                        'value_a': va,
                        'value_b': vb,
                        'delta_a_minus_b': round(va - vb, 1),
                        'mentions_a': da['mentions'],
                        'mentions_b': db['mentions'],
                        'comparable_sample': (not da['low_sample']) and (not db['low_sample']),
                    })

    warnings = list(cohort.warnings)
    if any(es['counts']['n_used'] == 0 for es in entity_summaries):
        warnings.append('insufficient_data:one_or_more_entities_empty')
    elif any(es['counts']['low_sample'] for es in entity_summaries):
        warnings.append('partial_data:low_sample_below_threshold')

    if cohort.n_used == 0:
        status = 'insufficient_data'
    elif any(w.startswith(('insufficient_data', 'partial_data', 'unknown_model_version', 'incompatible_cohort')) for w in warnings):
        status = 'partial_data'
    else:
        status = 'ok'

    return build_analytics_envelope(
        kind='comparison',
        status=status,
        filters={
            'entity_ids': [str(e.id) for e in entities],
            'start_date': start_d.isoformat(),
            'end_date': end_d.isoformat(),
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
            'entities': entity_summaries,
            'differences': differences,
            'evidence': evidence,
            'comparability_notes': comparability_notes,
        },
    )
