"""Pruebas de agregación, cohorte, muestreo determinista y desambiguación (INT-01..INT-04, INT-12, INT-20)."""

from __future__ import annotations

from datetime import datetime, timezone
from io import StringIO

from django.core.management import call_command
from django.test import TestCase

from backend.apps.reviewiq.dimensions import DIMENSION_VERSION
from backend.apps.reviewiq.intelligence.aggregation import summarize_dimension, summarize_entity
from backend.apps.reviewiq.intelligence.contracts import IntelligenceDomainError, ReviewRecord
from backend.apps.reviewiq.intelligence.provenance import get_active_model_id
from backend.apps.reviewiq.intelligence.repository import load_comparable_rows, resolve_entities
from backend.apps.reviewiq.models import ComentarioCrudo, DiagnosticoIQ, Entidad


def _make_review(
    entidad: Entidad,
    *,
    texto: str,
    stars: int,
    published_at: datetime | None,
    dims: list[str] | None = None,
    model_id: str | None = 'default',
    dim_version: str | None = DIMENSION_VERSION,
    source_stars: int | None = None,
) -> ComentarioCrudo:
    c = ComentarioCrudo.objects.create(
        entidad=entidad,
        texto=texto,
        estrellas_origen=source_stars if source_stars is not None else stars,
        fecha_publicacion=published_at,
    )
    resolved_model = get_active_model_id() if model_id == 'default' else model_id
    dims_list = list(dims or [])
    scores = {k: (1.0 if stars >= 4 else -1.0) if k in dims_list else 0.0 for k in (
        'atencion_cliente', 'envio_logistica', 'calidad_producto', 'precio_valor', 'ux_bugs'
    )}
    DiagnosticoIQ.objects.create(
        comentario=c,
        estrellas_predichas=stars,
        probabilidad_mayor=0.85,
        sentimiento_global='positivo' if stars >= 4 else ('negativo' if stars <= 2 else 'neutro'),
        atencion_cliente_score=scores['atencion_cliente'],
        envio_logistica_score=scores['envio_logistica'],
        calidad_producto_score=scores['calidad_producto'],
        precio_valor_score=scores['precio_valor'],
        ux_bugs_score=scores['ux_bugs'],
        model_id=resolved_model,
        dimension_version=dim_version,
        probabilidades={str(k): (0.85 if k == stars else 0.0375) for k in range(1, 6)},
        dimensiones_detectadas=dims_list,
    )
    return c


class IntelligenceAggregationAndCohortTests(TestCase):
    def test_int03_zero_mentions_dimension_is_null_never_50(self):
        rec = ReviewRecord(
            review_id='r-1',
            entity_id='e-1',
            entity_name='DemoApp',
            entity_category='delivery',
            entity_source='playstore',
            text='Excelente entrega rápida.',
            source_stars=5,
            published_at=datetime(2026, 3, 10, tzinfo=timezone.utc),
            captured_at=datetime(2026, 3, 10, tzinfo=timezone.utc),
            predicted_stars=5,
            confidence=0.9,
            sentiment='positivo',
            scores={'envio_logistica': 1.0},
            dimensions_detected=('envio_logistica',),
            model_id='m-1',
            dimension_version=DIMENSION_VERSION,
        )
        empty_dim = summarize_dimension([rec], 'ux_bugs')
        self.assertEqual(empty_dim['mentions'], 0)
        self.assertIsNone(empty_dim['score_100'])
        self.assertEqual(empty_dim['badge'], 'gris')
        self.assertIsNone(empty_dim['negative_rate_pct'])
        self.assertEqual(empty_dim['complaint_share_pct'], 0.0)

        present_dim = summarize_dimension([rec], 'envio_logistica')
        self.assertEqual(present_dim['mentions'], 1)
        self.assertEqual(present_dim['score_100'], 100.0)
        self.assertEqual(present_dim['badge'], 'verde')

    def test_int01_and_int02_legacy_and_incompatible_cohorts_are_excluded(self):
        ent = Entidad.objects.create(nombre='CohortApp', categoria='delivery', tipo_fuente='playstore')
        dt = datetime(2026, 4, 15, 12, 0, tzinfo=timezone.utc)
        # 3 actuales
        for i in range(3):
            _make_review(ent, texto=f'Reseña actual {i}', stars=4, published_at=dt, dims=['envio_logistica'])
        # 2 legacy sin model_id
        for i in range(2):
            _make_review(ent, texto=f'Reseña legacy {i}', stars=1, published_at=dt, dims=['ux_bugs'], model_id=None, dim_version=None)
        # 1 de otro modelo
        _make_review(ent, texto='Reseña otro modelo', stars=2, published_at=dt, dims=['ux_bugs'], model_id='reviewiq-old-000')

        cohort = load_comparable_rows(
            [ent],
            start_date=datetime(2026, 4, 1, tzinfo=timezone.utc).date(),
            end_date=datetime(2026, 5, 1, tzinfo=timezone.utc).date(),
        )
        self.assertEqual(cohort.n_total, 6)
        self.assertEqual(cohort.n_eligible, 3)
        self.assertEqual(cohort.n_used, 3)
        self.assertEqual(cohort.excluded_legacy_count, 2)
        self.assertEqual(cohort.excluded_other_cohort_count, 1)
        self.assertTrue(any(w == 'unknown_model_version:2' for w in cohort.warnings))
        self.assertTrue(any(w == 'incompatible_cohort:1' for w in cohort.warnings))

    def test_int04_deterministic_sample_hash_is_reproducible(self):
        ent = Entidad.objects.create(nombre='StableApp', categoria='delivery', tipo_fuente='playstore')
        dt = datetime(2026, 4, 10, tzinfo=timezone.utc)
        for i in range(12):
            _make_review(ent, texto=f'Comentario estable número {i}', stars=(i % 5) + 1, published_at=dt)

        c1 = load_comparable_rows(
            [ent],
            start_date=datetime(2026, 4, 1, tzinfo=timezone.utc).date(),
            end_date=datetime(2026, 5, 1, tzinfo=timezone.utc).date(),
        )
        c2 = load_comparable_rows(
            [ent],
            start_date=datetime(2026, 4, 1, tzinfo=timezone.utc).date(),
            end_date=datetime(2026, 5, 1, tzinfo=timezone.utc).date(),
        )
        self.assertEqual(c1.sample_hash, c2.sample_hash)
        self.assertIsNotNone(c1.sample_hash)
        s1 = summarize_entity(c1.records_by_entity[str(ent.id)])
        s2 = summarize_entity(c2.records_by_entity[str(ent.id)])
        self.assertEqual(s1, s2)

    def test_int12_ambiguous_entity_raises_structured_candidates(self):
        Entidad.objects.create(nombre='Banco Sol', identificador_externo='bo.bancosol', categoria='banca_finanzas', tipo_fuente='playstore')
        Entidad.objects.create(nombre='Banco Union', identificador_externo='bo.bancounion', categoria='banca_finanzas', tipo_fuente='playstore')

        with self.assertRaises(IntelligenceDomainError) as ctx:
            resolve_entities(['Banco'], min_count=1, max_count=1)
        self.assertEqual(ctx.exception.code, 'ambiguous_entity')
        names = [c['nombre'] for c in ctx.exception.details['candidates']]
        self.assertIn('Banco Sol', names)
        self.assertIn('Banco Union', names)

    def test_int20_reanalyze_reviews_command_backfills_legacy_rows(self):
        ent = Entidad.objects.create(nombre='BackfillApp', categoria='delivery', tipo_fuente='manual')
        dt = datetime(2026, 4, 10, tzinfo=timezone.utc)
        c = _make_review(
            ent,
            texto='El pedido tardó dos horas y llegó frío.',
            stars=1,
            published_at=dt,
            model_id=None,
            dim_version=None,
        )
        out_dry = StringIO()
        call_command('reanalyze_reviews', '--entity', 'BackfillApp', '--dry-run', stdout=out_dry)
        c.diagnostico.refresh_from_db()
        self.assertIsNone(c.diagnostico.model_id)

        out_real = StringIO()
        call_command('reanalyze_reviews', '--entity', 'BackfillApp', '--resume', stdout=out_real)
        c.diagnostico.refresh_from_db()
        self.assertIsNotNone(c.diagnostico.model_id)
        self.assertEqual(c.diagnostico.dimension_version, DIMENSION_VERSION)
        self.assertIsNotNone(c.diagnostico.fecha_reanalisis)
        self.assertTrue(isinstance(c.diagnostico.probabilidades, dict))
