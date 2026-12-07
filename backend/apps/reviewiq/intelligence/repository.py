"""Repositorio analítico: resolución inequívoca de entidades, filtros y cohortes comparables."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any

from backend.apps.reviewiq.dimensions import DIMENSION_KEYS, DIMENSION_VERSION
from backend.apps.reviewiq.intelligence.contracts import (
    IntelligenceDomainError,
    ReviewRecord,
    VALID_DATE_BASES,
    VALID_DIMENSIONS,
    analytics_config,
)
from backend.apps.reviewiq.intelligence.provenance import (
    compute_sample_hash,
    deterministic_sample,
    get_active_model_id,
)
from backend.apps.reviewiq.models import ComentarioCrudo, Entidad


def _normalize_name(value: str) -> str:
    return ' '.join((value or '').strip().lower().split())


def validate_dimensions_param(dimensions: list[str] | None) -> list[str]:
    if dimensions is None:
        return list(VALID_DIMENSIONS)
    if not isinstance(dimensions, list) or not all(isinstance(d, str) for d in dimensions):
        raise IntelligenceDomainError('El parámetro "dimensions" debe ser una lista de claves válidas.', code='invalid_dimensions')
    cleaned = []
    for d in dimensions:
        if d not in VALID_DIMENSIONS:
            raise IntelligenceDomainError(
                f"Dimensión inválida '{d}'. Permitidas: {', '.join(VALID_DIMENSIONS)}.",
                code='invalid_dimensions',
            )
        if d not in cleaned:
            cleaned.append(d)
    return cleaned or list(VALID_DIMENSIONS)


def parse_date_range(
    start_date: str | None = None,
    end_date: str | None = None,
    *,
    date_basis: str = 'publication',
) -> tuple[date, date, str]:
    cfg = analytics_config()
    basis = (date_basis or 'publication').strip().lower()
    if basis not in VALID_DATE_BASES:
        raise IntelligenceDomainError(
            f"date_basis inválido '{basis}'. Use 'publication' o 'capture'.",
            code='invalid_date_basis',
        )

    today_utc = datetime.now(timezone.utc).date()
    if not start_date and not end_date:
        end_d = today_utc + timedelta(days=1)  # fin exclusivo para incluir hoy completo
        start_d = end_d - timedelta(days=90)
        return start_d, end_d, basis

    try:
        start_d = date.fromisoformat(start_date) if start_date else None
        end_d = date.fromisoformat(end_date) if end_date else None
    except (TypeError, ValueError) as exc:
        raise IntelligenceDomainError(
            'Las fechas start_date y end_date deben usar formato ISO YYYY-MM-DD.',
            code='invalid_date',
        ) from exc

    if start_d is None and end_d is not None:
        start_d = end_d - timedelta(days=90)
    elif start_d is not None and end_d is None:
        end_d = today_utc + timedelta(days=1)

    assert start_d is not None and end_d is not None
    if start_d >= end_d:
        raise IntelligenceDomainError(
            'start_date debe ser estrictamente anterior a end_date (intervalo [inicio, fin)).',
            code='invalid_date_range',
        )
    if (end_d - start_d).days > cfg['max_days']:
        raise IntelligenceDomainError(
            f"El intervalo máximo permitido es de {cfg['max_days']} días.",
            code='date_range_too_large',
        )
    return start_d, end_d, basis


def resolve_entities(
    identifiers: list[str],
    *,
    min_count: int = 1,
    max_count: int | None = None,
) -> list[Entidad]:
    """Resuelve UUIDs o nombres exactos/únicos sin elegir silenciosamente homónimos."""
    cfg = analytics_config()
    cap = max_count if max_count is not None else cfg['max_entities']

    if not isinstance(identifiers, list) or not all(isinstance(x, str) and x.strip() for x in identifiers):
        raise IntelligenceDomainError('Debe proporcionar una lista de identificadores o nombres de entidad válidos.', code='invalid_entities')

    cleaned_inputs = [x.strip() for x in identifiers]
    if len(cleaned_inputs) < min_count:
        raise IntelligenceDomainError(
            f'Se requieren al menos {min_count} entidades distintas.',
            code='insufficient_entities',
        )
    if len(cleaned_inputs) > cap:
        raise IntelligenceDomainError(
            f'Se permiten como máximo {cap} entidades por consulta.',
            code='too_many_entities',
        )

    all_entities = list(Entidad.objects.all().order_by('id'))
    by_uuid = {str(e.id): e for e in all_entities}
    resolved: list[Entidad] = []
    seen_ids: set[str] = set()

    for raw in cleaned_inputs:
        matched: Entidad | None = None
        # 1. Intentar UUID exacto
        try:
            uid = str(uuid.UUID(raw))
            matched = by_uuid.get(uid)
            if matched is None:
                raise IntelligenceDomainError(
                    'Una o más entidades solicitadas no están disponibles en el catálogo autorizado.',
                    code='entity_not_found',
                )
        except ValueError:
            # 2. Nombre exacto normalizado
            target = _normalize_name(raw)
            exact = [e for e in all_entities if _normalize_name(e.nombre) == target]
            if len(exact) == 1:
                matched = exact[0]
            elif len(exact) > 1:
                raise IntelligenceDomainError(
                    f"Existe ambigüedad para '{raw}': seleccione una entidad específica.",
                    code='ambiguous_entity',
                    details={
                        'query': raw,
                        'candidates': [
                            {
                                'id': str(e.id),
                                'nombre': e.nombre,
                                'categoria': e.get_categoria_display(),
                                'identificador_externo': e.identificador_externo,
                            }
                            for e in exact[:6]
                        ],
                    },
                )
            else:
                partial = [e for e in all_entities if target in _normalize_name(e.nombre)]
                if len(partial) == 1:
                    matched = partial[0]
                elif len(partial) > 1:
                    raise IntelligenceDomainError(
                        f"Múltiples entidades coinciden con '{raw}': indique cuál desea analizar.",
                        code='ambiguous_entity',
                        details={
                            'query': raw,
                            'candidates': [
                                {
                                    'id': str(e.id),
                                    'nombre': e.nombre,
                                    'categoria': e.get_categoria_display(),
                                    'identificador_externo': e.identificador_externo,
                                }
                                for e in partial[:6]
                            ],
                        },
                    )
                else:
                    raise IntelligenceDomainError(
                        f"No se encontró ninguna entidad registrada para '{raw}'.",
                        code='entity_not_found',
                    )

        eid = str(matched.id)
        if eid not in seen_ids:
            seen_ids.add(eid)
            resolved.append(matched)

    if len(resolved) < min_count:
        raise IntelligenceDomainError(
            f'Se requieren al menos {min_count} entidades diferentes (se recibieron duplicadas).',
            code='insufficient_entities',
        )
    return sorted(resolved, key=lambda e: str(e.id))


@dataclass
class CohortLoadResult:
    records_by_entity: dict[str, list[ReviewRecord]]
    all_records: list[ReviewRecord]
    n_total: int
    n_eligible: int
    n_used: int
    date_missing_count: int
    excluded_legacy_count: int
    excluded_other_cohort_count: int
    selected_model_id: str | None
    selected_dimension_version: str
    sample_capped: bool
    sample_hash: str
    warnings: list[str]
    per_entity_counts: dict[str, dict[str, Any]]


def load_comparable_rows(
    entities: list[Entidad],
    *,
    start_date: date,
    end_date: date,
    date_basis: str = 'publication',
    stratify_by_month: bool = False,
    allow_legacy_fallback: bool = False,
) -> CohortLoadResult:
    """Carga comentarios y diagnósticos comparables con denominadores explícitos."""
    cfg = analytics_config()
    start_dt = datetime(start_date.year, start_date.month, start_date.day, tzinfo=timezone.utc)
    end_dt = datetime(end_date.year, end_date.month, end_date.day, tzinfo=timezone.utc)
    entity_ids = [e.id for e in entities]

    qs = (
        ComentarioCrudo.objects.filter(entidad_id__in=entity_ids)
        .select_related('entidad', 'diagnostico')
        .order_by('id')
    )

    date_missing_count = 0
    in_range_comments: list[ComentarioCrudo] = []
    per_entity_total: dict[str, int] = {str(e.id): 0 for e in entities}

    for comment in qs:
        ref_dt = comment.fecha_publicacion if date_basis == 'publication' else comment.fecha_captura
        if ref_dt is None:
            date_missing_count += 1
            continue
        if ref_dt.tzinfo is None:
            ref_dt = ref_dt.replace(tzinfo=timezone.utc)
        if start_dt <= ref_dt < end_dt:
            in_range_comments.append(comment)
            per_entity_total[str(comment.entidad_id)] += 1

    n_total = len(in_range_comments)
    warnings: list[str] = []
    if date_missing_count > 0 and date_basis == 'publication':
        warnings.append(f'date_missing:{date_missing_count}')

    # Separar diagnósticos con procedencia conocida vs legacy sin versión
    with_provenance: list[tuple[ComentarioCrudo, Any]] = []
    legacy_rows: list[tuple[ComentarioCrudo, Any]] = []
    for c in in_range_comments:
        diag = getattr(c, 'diagnostico', None)
        if diag is None:
            continue
        if diag.model_id and diag.dimension_version and diag.dimensiones_detectadas is not None:
            with_provenance.append((c, diag))
        else:
            legacy_rows.append((c, diag))

    excluded_legacy_count = len(legacy_rows)
    excluded_other_cohort_count = 0
    active_model = get_active_model_id()

    chosen_pairs: list[tuple[ComentarioCrudo, Any]] = []
    selected_model_id: str | None = active_model
    selected_dim_ver = DIMENSION_VERSION

    if with_provenance:
        # Elegir cohorte del modelo activo si tiene registros; si no, la cohorte con más registros
        by_cohort: dict[tuple[str, str], list[tuple[ComentarioCrudo, Any]]] = {}
        for pair in with_provenance:
            key = (pair[1].model_id, pair[1].dimension_version)
            by_cohort.setdefault(key, []).append(pair)

        active_key = (active_model, DIMENSION_VERSION) if active_model else None
        if active_key and active_key in by_cohort:
            chosen_key = active_key
        else:
            chosen_key = max(sorted(by_cohort), key=lambda k: len(by_cohort[k]))

        selected_model_id, selected_dim_ver = chosen_key
        chosen_pairs = by_cohort[chosen_key]
        excluded_other_cohort_count = len(with_provenance) - len(chosen_pairs)
        if excluded_other_cohort_count > 0:
            warnings.append(f'incompatible_cohort:{excluded_other_cohort_count}')
        if excluded_legacy_count > 0:
            warnings.append(f'unknown_model_version:{excluded_legacy_count}')
    elif legacy_rows and allow_legacy_fallback:
        selected_model_id = None
        selected_dim_ver = 'legacy-unknown'
        chosen_pairs = legacy_rows
        excluded_legacy_count = 0
        warnings.append('unknown_model_version:legacy_cohort_used')
    elif legacy_rows:
        warnings.append(f'unknown_model_version:{excluded_legacy_count}')

    # Construir DTOs validados por entidad
    eligible_by_entity: dict[str, list[ReviewRecord]] = {str(e.id): [] for e in entities}
    for c, d in chosen_pairs:
        scores = {dim: float(getattr(d, f'{dim}_score', 0.0)) for dim in DIMENSION_KEYS}
        if d.dimensiones_detectadas is not None:
            detected = tuple(dim for dim in d.dimensiones_detectadas if dim in DIMENSION_KEYS)
        else:
            detected = tuple(dim for dim in DIMENSION_KEYS if scores[dim] != 0.0)
        rec = ReviewRecord(
            review_id=str(c.id),
            entity_id=str(c.entidad_id),
            entity_name=c.entidad.nombre,
            entity_category=c.entidad.categoria,
            entity_source=c.entidad.tipo_fuente,
            text=c.texto,
            source_stars=int(c.estrellas_origen) if c.estrellas_origen is not None else None,
            predicted_stars=int(d.estrellas_predichas),
            confidence=float(d.probabilidad_mayor),
            sentiment=d.sentimiento_global,
            scores=scores,
            dimensions_detected=detected,
            model_id=d.model_id,
            dimension_version=d.dimension_version,
            published_at=c.fecha_publicacion,
            captured_at=c.fecha_captura,
        )
        eligible_by_entity[str(c.entidad_id)].append(rec)

    n_eligible = sum(len(v) for v in eligible_by_entity.values())

    # Muestreo determinista acotado por entidad y total
    per_entity_cap = cfg['max_reviews_per_entity']
    total_cap = cfg['max_reviews_total']
    sample_capped = False
    records_by_entity: dict[str, list[ReviewRecord]] = {}
    all_used: list[ReviewRecord] = []

    for e in entities:
        eid = str(e.id)
        sampled, capped = deterministic_sample(
            eligible_by_entity[eid],
            per_entity_cap,
            seed=cfg['sample_seed'],
            stratify_by_month=stratify_by_month,
        )
        if capped:
            sample_capped = True
        records_by_entity[eid] = sampled
        all_used.extend(sampled)

    if len(all_used) > total_cap:
        all_used, _ = deterministic_sample(
            all_used,
            total_cap,
            seed=cfg['sample_seed'],
            stratify_by_month=stratify_by_month,
        )
        sample_capped = True
        allowed_ids = {r.review_id for r in all_used}
        records_by_entity = {
            eid: [r for r in recs if r.review_id in allowed_ids]
            for eid, recs in records_by_entity.items()
        }

    if sample_capped:
        warnings.append('sample_capped')

    per_entity_counts: dict[str, dict[str, Any]] = {}
    for e in entities:
        eid = str(e.id)
        nt = per_entity_total[eid]
        ne = len(eligible_by_entity[eid])
        nu = len(records_by_entity[eid])
        per_entity_counts[eid] = {
            'n_total': nt,
            'n_eligible': ne,
            'n_used': nu,
            'coverage': round(ne / nt, 4) if nt > 0 else 0.0,
            'low_sample': nu < cfg['min_reviews'],
        }

    return CohortLoadResult(
        records_by_entity=records_by_entity,
        all_records=sorted(all_used, key=lambda r: r.review_id),
        n_total=n_total,
        n_eligible=n_eligible,
        n_used=len(all_used),
        date_missing_count=date_missing_count,
        excluded_legacy_count=excluded_legacy_count,
        excluded_other_cohort_count=excluded_other_cohort_count,
        selected_model_id=selected_model_id,
        selected_dimension_version=selected_dim_ver,
        sample_capped=sample_capped,
        sample_hash=compute_sample_hash(r.review_id for r in all_used),
        warnings=warnings,
        per_entity_counts=per_entity_counts,
    )
