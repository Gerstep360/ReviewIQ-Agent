"""Servicio de dominio CU-27: Generar planes de mejora comercial priorizados y comprobables."""

from __future__ import annotations

from typing import Any

from backend.apps.agent.playbook import DIMENSION_PROTOCOLS, lookup_playbook
from backend.apps.reviewiq.intelligence.aggregation import summarize_entity
from backend.apps.reviewiq.intelligence.contracts import (
    DIMENSION_LABELS,
    analytics_config,
    build_analytics_envelope,
)
from backend.apps.reviewiq.intelligence.provenance import utc_now_iso
from backend.apps.reviewiq.intelligence.recurring_issues import detect_recurring_issues_from_records
from backend.apps.reviewiq.intelligence.repository import (
    load_comparable_rows,
    parse_date_range,
    resolve_entities,
    validate_dimensions_param,
)

DEFAULT_INDICATORS = {
    'atencion_cliente': ('Tasa de quejas en Atención al Cliente', '% del total de reseñas', 'Equipo de Experiencia al Cliente (CX)', 'Corto plazo (2–4 semanas)'),
    'envio_logistica': ('Tasa de quejas en Envío y Logística', '% del total de reseñas', 'Operaciones y Logística', 'Corto plazo (2–4 semanas)'),
    'calidad_producto': ('Tasa de quejas en Calidad de Producto', '% del total de reseñas', 'Control de Calidad y Producto', 'Mediano plazo (4–8 semanas)'),
    'precio_valor': ('Tasa de quejas en Precio y Valor', '% del total de reseñas', 'Equipo Comercial y Pricing', 'Mediano plazo (4–8 semanas)'),
    'ux_bugs': ('Tasa de quejas en Estabilidad y UX/Bugs', '% del total de reseñas', 'Ingeniería / Producto Digital', 'Corto plazo (1–3 semanas)'),
    'sin_dimension': ('Tasa de reseñas críticas sin dimensión específica', '% del total de reseñas', 'Equipo de Producto y CX', 'Mediano plazo (4–6 semanas)'),
}


def compute_priority_score(frequency: float, severity: float) -> float:
    return round(100.0 * float(frequency) * float(severity), 2)


def build_improvement_evidence(
    entity_identifier: str,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
    dimensions: list[str] | None = None,
    goal: str | None = None,
    date_basis: str = 'publication',
    allow_legacy_fallback: bool = False,
) -> dict[str, Any]:
    cfg = analytics_config()
    dims = validate_dimensions_param(dimensions)
    start_d, end_d, basis = parse_date_range(start_date, end_date, date_basis=date_basis)
    entity = resolve_entities([entity_identifier], min_count=1, max_count=1)[0]

    cohort = load_comparable_rows(
        [entity],
        start_date=start_d,
        end_date=end_d,
        date_basis=basis,
        allow_legacy_fallback=allow_legacy_fallback,
    )
    records = cohort.records_by_entity[str(entity.id)]
    baseline = summarize_entity(records, dimensions=dims)
    issues_data = detect_recurring_issues_from_records(records, dimensions=dims, min_occurrences=3)

    n_used = cohort.n_used
    warnings = list(cohort.warnings)
    priorities: list[dict[str, Any]] = []
    unclassified_priorities: list[dict[str, Any]] = []
    protocols_by_id: dict[str, dict[str, Any]] = {}

    if n_used > 0:
        # 1. Priorizar grupos recurrentes con dimensión conocida (MVP)
        for grp in issues_data['groups']:
            dim = grp['dimension']
            freq = grp['count'] / n_used
            sev = float(grp['severity'] or 0.5)
            score = compute_priority_score(freq, sev)
            ind_name, ind_unit, default_owner, horizon = DEFAULT_INDICATORS.get(
                dim, DEFAULT_INDICATORS['sin_dimension']
            )
            playbook = lookup_playbook(stars=1, dimensions=[dim] if dim in DIMENSION_PROTOCOLS else [])
            section_ids = [playbook['severity_protocol']['section_id']]
            actions: list[str] = []
            owner = default_owner
            for dp in playbook['dimension_protocols']:
                section_ids.append(dp['section_id'])
                protocols_by_id[dp['section_id']] = dp
                owner = dp.get('owner', owner)
                actions.extend(dp.get('actions', []))
            protocols_by_id[playbook['severity_protocol']['section_id']] = playbook['severity_protocol']

            if not actions:
                actions = [
                    'Revisar manualmente los extractos agrupados para identificar la causa operativa raíz.',
                    'Establecer medición periódica de seguimiento sobre la muestra de nuevas reseñas.',
                ]

            baseline_pct = round(100.0 * freq, 1)
            proposed_target_pct = round(max(0.0, baseline_pct * 0.5), 1)
            item = {
                'priority_id': f"pri-{grp['issue_id']}",
                'issue_id': grp['issue_id'],
                'dimension': dim,
                'dimension_label': grp['dimension_label'],
                'specificity': 'recurring_cluster',
                'problem_summary': grp['label_hint'],
                'count': grp['count'],
                'frequency_pct': baseline_pct,
                'severity': sev,
                'priority_score': score,
                'suggested_owner': owner,
                'suggested_horizon': horizon,
                'tracking_indicator': ind_name,
                'baseline_value': baseline_pct,
                'baseline_unit': ind_unit,
                'proposed_target': {
                    'value': proposed_target_pct,
                    'unit': ind_unit,
                    'label': f'Propuesta orientativa: reducir de {baseline_pct}% a {proposed_target_pct}% (no garantizado)',
                },
                'playbook_section_ids': section_ids,
                'suggested_actions': actions[:3],
                'examples': grp['examples'],
            }
            if dim == 'sin_dimension':
                unclassified_priorities.append(item)
            else:
                priorities.append(item)

        # 2. Respaldo por dimensión si no se formaron grupos recurrentes con dimensión
        if not priorities:
            for dsum in baseline['dimensions']:
                neg_cnt = dsum['negative_count']
                if neg_cnt <= 0:
                    continue
                dim = dsum['dimension']
                freq = neg_cnt / n_used
                sev = float(dsum['severity'] or 0.5)
                score = compute_priority_score(freq, sev)
                ind_name, ind_unit, default_owner, horizon = DEFAULT_INDICATORS[dim]
                playbook = lookup_playbook(stars=2, dimensions=[dim])
                section_ids = [playbook['severity_protocol']['section_id']]
                actions = []
                owner = default_owner
                for dp in playbook['dimension_protocols']:
                    section_ids.append(dp['section_id'])
                    protocols_by_id[dp['section_id']] = dp
                    owner = dp.get('owner', owner)
                    actions.extend(dp.get('actions', []))
                protocols_by_id[playbook['severity_protocol']['section_id']] = playbook['severity_protocol']

                baseline_pct = round(100.0 * freq, 1)
                proposed_target_pct = round(max(0.0, baseline_pct * 0.5), 1)
                priorities.append({
                    'priority_id': f'pri-dim-{dim}',
                    'issue_id': None,
                    'dimension': dim,
                    'dimension_label': DIMENSION_LABELS.get(dim, dim),
                    'specificity': 'dimension_level',
                    'problem_summary': f"Quejas registradas en {DIMENSION_LABELS.get(dim, dim)} (sin subgrupo textual repetido)",
                    'count': neg_cnt,
                    'frequency_pct': baseline_pct,
                    'severity': sev,
                    'priority_score': score,
                    'suggested_owner': owner,
                    'suggested_horizon': horizon,
                    'tracking_indicator': ind_name,
                    'baseline_value': baseline_pct,
                    'baseline_unit': ind_unit,
                    'proposed_target': {
                        'value': proposed_target_pct,
                        'unit': ind_unit,
                        'label': f'Propuesta orientativa: reducir de {baseline_pct}% a {proposed_target_pct}% (no garantizado)',
                    },
                    'playbook_section_ids': section_ids,
                    'suggested_actions': actions[:3],
                    'examples': [],
                })

        priorities.sort(key=lambda p: (-p['priority_score'], -p['count'], p['priority_id']))
        priorities = priorities[:5]

    if n_used == 0 or (not priorities and not unclassified_priorities):
        status = 'insufficient_data'
        warnings.append('insufficient_data:no_negative_evidence_for_plan')
    elif n_used < cfg['min_reviews'] or any(
        w.startswith(('unknown_model_version', 'incompatible_cohort')) for w in warnings
    ):
        status = 'partial_data'
        if n_used < cfg['min_reviews']:
            warnings.append('partial_data:low_sample_below_threshold')
    else:
        status = 'ok'

    return build_analytics_envelope(
        kind='improvement_plan',
        status=status,
        filters={
            'entity_ids': [str(entity.id)],
            'start_date': start_d.isoformat(),
            'end_date': end_d.isoformat(),
            'date_basis': basis,
            'dimensions': dims,
            'goal': (goal or '').strip() or None,
            'timezone': 'UTC',
        },
        provenance={
            'model_id': cohort.selected_model_id,
            'dimension_version': cohort.selected_dimension_version,
            'priority_formula': 'round(100 * (count / n_used) * severity, 2)',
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
            'goal': (goal or '').strip() or None,
            'baseline_metrics': baseline,
            'priorities': priorities,
            'unclassified_priorities': unclassified_priorities[:3],
            'protocols': list(protocols_by_id.values()),
            'notice': (
                'Plan orientativo basado en la muestra disponible; las metas son propuestas editables '
                'y su generación no ejecuta acciones comerciales automáticamente.'
            ),
        },
    )
