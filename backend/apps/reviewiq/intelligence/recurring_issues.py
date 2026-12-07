"""Servicio de dominio CU-28: Detectar problemas recurrentes mediante TF-IDF + clustering determinista."""

from __future__ import annotations

import hashlib
from statistics import mean
from typing import Any

import numpy as np
from sklearn.cluster import AgglomerativeClustering
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from backend.apps.reviewiq.intelligence.contracts import (
    DIMENSION_LABELS,
    ReviewRecord,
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
from ml.nlp.normalize import normalize_text
from ml.nlp.stopwords import get_stopwords

ALGORITHM_VERSION = 'tfidf-agglom-v1'
CLUSTER_STOPWORDS = sorted(get_stopwords(protect_negations=True) - {'pero', 'aunque'})


def _normalize_for_clustering(text: str) -> str:
    """Normaliza preservando negaciones españolas y tokens informativos."""
    norm = normalize_text(text, preserve_accents=False, number_policy='marker', emoji_policy='remove')
    tokens = [tok for tok in norm.split() if tok not in CLUSTER_STOPWORDS and len(tok) > 1]
    return ' '.join(tokens)


def _deterministic_issue_id(dimension: str, review_ids: list[str]) -> str:
    payload = f'{ALGORITHM_VERSION}:{dimension}:' + ','.join(sorted(review_ids))
    return f'iss-{hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]}'


def _cluster_dimension_records(
    records: list[ReviewRecord],
    *,
    dimension: str,
    min_occurrences: int,
    distance_threshold: float,
    total_used: int,
    total_negative: int,
    max_examples: int,
    max_excerpt_chars: int,
) -> tuple[list[dict[str, Any]], set[str]]:
    ordered = sorted(records, key=lambda r: r.review_id)
    if len(ordered) < min_occurrences:
        return [], set()

    processed = [_normalize_for_clustering(r.text) for r in ordered]
    non_empty = [idx for idx, txt in enumerate(processed) if txt.strip()]
    if len(non_empty) < min_occurrences:
        return [], set()

    subset_records = [ordered[i] for i in non_empty]
    subset_texts = [processed[i] for i in non_empty]

    try:
        vectorizer = TfidfVectorizer(
            analyzer='word',
            ngram_range=(1, 2),
            min_df=2,
            max_features=12000,
            sublinear_tf=True,
            norm='l2',
        )
        matrix = vectorizer.fit_transform(subset_texts)
    except ValueError:
        return [], set()

    valid_idx = np.flatnonzero(matrix.getnnz(axis=1) > 0)
    if len(valid_idx) < min_occurrences:
        return [], set()

    valid_matrix = matrix[valid_idx]
    valid_records = [subset_records[i] for i in valid_idx]

    sim = cosine_similarity(valid_matrix)
    distance = np.clip(1.0 - sim, 0.0, 1.0)
    np.fill_diagonal(distance, 0.0)

    clustering = AgglomerativeClustering(
        n_clusters=None,
        distance_threshold=distance_threshold,
        metric='precomputed',
        linkage='average',
    )
    labels = clustering.fit_predict(distance)

    feature_names = vectorizer.get_feature_names_out()
    by_label: dict[int, list[int]] = {}
    for pos, lbl in enumerate(labels):
        by_label.setdefault(int(lbl), []).append(pos)

    groups: list[dict[str, Any]] = []
    clustered_ids: set[str] = set()

    for positions in by_label.values():
        if len(positions) < min_occurrences:
            continue
        group_recs = [valid_records[p] for p in positions]
        group_ids = sorted(r.review_id for r in group_recs)
        clustered_ids.update(group_ids)

        sub_mat = valid_matrix[positions]
        centroid = np.asarray(sub_mat.mean(axis=0)).ravel()
        top_term_idx = np.argsort(-centroid)[:5]
        terms = [str(feature_names[i]) for i in top_term_idx if centroid[i] > 0]

        # Elegir hasta max_examples más cercanos al centroide (desempate por review_id)
        sim_to_centroid = np.asarray(sub_mat @ centroid).ravel()
        ranked_pos = sorted(
            range(len(positions)),
            key=lambda idx: (-float(sim_to_centroid[idx]), group_recs[idx].review_id),
        )[:max_examples]

        examples = [
            {
                'review_id': group_recs[idx].review_id,
                'predicted_stars': group_recs[idx].predicted_stars,
                'source_stars': group_recs[idx].source_stars,
                'excerpt': sanitize_excerpt(group_recs[idx].text, max_excerpt_chars),
            }
            for idx in ranked_pos
        ]

        if dimension == 'sin_dimension':
            # Escala explícita para quejas sin dimensión léxica: 1★ -> 1.0, 2★ -> 0.5
            sev_vals = [1.0 if r.predicted_stars == 1 else 0.5 for r in group_recs]
            severity = round(mean(sev_vals), 3)
            dim_label = 'Sin dimensión específica'
        else:
            sev_vals = [abs(r.scores.get(dimension, 0.0)) for r in group_recs if r.scores.get(dimension, 0.0) < 0.0]
            severity = round(mean(sev_vals), 3) if sev_vals else 0.5
            dim_label = DIMENSION_LABELS.get(dimension, dimension)

        label_hint = (
            f"{dim_label}: {', '.join(terms[:3])}"
            if terms
            else f"{dim_label}: quejas frecuentes"
        )

        avg_stars = round(mean(r.predicted_stars for r in group_recs), 2) if group_recs else None

        groups.append({
            'issue_id': _deterministic_issue_id(dimension, group_ids),
            'dimension': dimension,
            'dimension_label': dim_label,
            'label_hint': label_hint,
            'terms': terms,
            'count': len(group_recs),
            'share_of_all_reviews_pct': round(100.0 * len(group_recs) / total_used, 1) if total_used > 0 else 0.0,
            'share_of_negative_reviews_pct': round(100.0 * len(group_recs) / total_negative, 1) if total_negative > 0 else 0.0,
            'avg_predicted_stars': avg_stars,
            'severity': severity,
            'examples': examples,
        })

    return groups, clustered_ids


def detect_recurring_issues_from_records(
    records: list[ReviewRecord],
    *,
    dimensions: list[str],
    min_occurrences: int = 3,
    distance_threshold: float | None = None,
) -> dict[str, Any]:
    cfg = analytics_config()
    dist_thr = distance_threshold if distance_threshold is not None else cfg['cluster_distance']
    min_occ = max(2, int(min_occurrences or 3))

    negative_records = [r for r in records if r.predicted_stars in (1, 2)]
    total_used = len(records)
    total_negative = len(negative_records)

    all_groups: list[dict[str, Any]] = []
    clustered_review_ids: set[str] = set()

    for dim in dimensions:
        dim_negs = [r for r in negative_records if dim in r.dimensions_detected]
        dim_groups, dim_clustered = _cluster_dimension_records(
            dim_negs,
            dimension=dim,
            min_occurrences=min_occ,
            distance_threshold=dist_thr,
            total_used=total_used,
            total_negative=total_negative,
            max_examples=cfg['max_examples'],
            max_excerpt_chars=cfg['max_excerpt_chars'],
        )
        all_groups.extend(dim_groups)
        clustered_review_ids.update(dim_clustered)

    # Grupo adicional sin_dimension para no perder quejas fuera del diccionario léxico
    no_dim_negs = [r for r in negative_records if not r.dimensions_detected]
    no_dim_groups, no_dim_clustered = _cluster_dimension_records(
        no_dim_negs,
        dimension='sin_dimension',
        min_occurrences=min_occ,
        distance_threshold=dist_thr,
        total_used=total_used,
        total_negative=total_negative,
        max_examples=cfg['max_examples'],
        max_excerpt_chars=cfg['max_excerpt_chars'],
    )
    all_groups.extend(no_dim_groups)
    clustered_review_ids.update(no_dim_clustered)

    all_groups.sort(key=lambda g: (-g['count'], -(g['severity'] or 0.0), g['issue_id']))
    max_groups = cfg['max_groups']
    truncated = max(0, len(all_groups) - max_groups)
    visible_groups = all_groups[:max_groups]
    n_unclustered = max(0, total_negative - len(clustered_review_ids))

    return {
        'groups': visible_groups,
        'n_negative': total_negative,
        'n_clustered_unique': len(clustered_review_ids),
        'n_unclustered': n_unclustered,
        'min_occurrences': min_occ,
        'algorithm_version': ALGORITHM_VERSION,
        'threshold': dist_thr,
        'truncated_groups': truncated,
        'limitations': (
            'Los grupos son candidatos descriptivos formados por similitud TF-IDF (n-gramas 1–2) '
            'sobre la muestra seleccionada; una misma reseña puede aparecer en múltiples dimensiones '
            'y TF-IDF no agrupa automáticamente sinónimos sin vocabulario compartido.'
        ),
    }


def detect_recurring_issues(
    entity_identifier: str,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
    dimensions: list[str] | None = None,
    min_occurrences: int = 3,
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
    result = detect_recurring_issues_from_records(
        records,
        dimensions=dims,
        min_occurrences=min_occurrences,
    )

    warnings = list(cohort.warnings)
    if cohort.n_used == 0:
        status = 'insufficient_data'
        warnings.append('insufficient_data:no_eligible_reviews')
    elif cohort.n_used < cfg['min_reviews'] or result['n_negative'] < max(2, int(min_occurrences or 3)):
        status = 'partial_data'
        warnings.append('partial_data:small_sample_for_clustering')
    elif any(w.startswith(('unknown_model_version', 'incompatible_cohort')) for w in warnings):
        status = 'partial_data'
    else:
        status = 'ok'

    return build_analytics_envelope(
        kind='recurring_issues',
        status=status,
        filters={
            'entity_ids': [str(entity.id)],
            'start_date': start_d.isoformat(),
            'end_date': end_d.isoformat(),
            'date_basis': basis,
            'dimensions': dims,
            'min_occurrences': result['min_occurrences'],
            'timezone': 'UTC',
        },
        provenance={
            'model_id': cohort.selected_model_id,
            'dimension_version': cohort.selected_dimension_version,
            'algorithm_version': ALGORITHM_VERSION,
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
            **result,
        },
    )
