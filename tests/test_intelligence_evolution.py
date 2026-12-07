"""Pruebas de CU-29 Evolución temporal (INT-13..INT-15)."""

from __future__ import annotations

from datetime import datetime, timezone

from django.test import TestCase, override_settings

from backend.apps.reviewiq.intelligence.contracts import IntelligenceDomainError
from backend.apps.reviewiq.intelligence.evolution import get_reputation_evolution
from backend.apps.reviewiq.models import Entidad
from tests.test_intelligence_aggregation import _make_review


class IntelligenceEvolutionTests(TestCase):
    def setUp(self):
        self.ent = Entidad.objects.create(nombre='TrendApp', categoria='delivery', tipo_fuente='playstore')
        # Enero 2026: 30 reseñas malas (1★) para superar umbral ANALYTICS_MIN_REVIEWS=30
        for i in range(30):
            _make_review(
                self.ent,
                texto=f'Enero malo {i}',
                stars=1,
                published_at=datetime(2026, 1, 2 + (i % 25), tzinfo=timezone.utc),
                dims=['envio_logistica'],
            )
        # Febrero 2026: vacío a propósito (debe salir null, NUNCA interpolado)
        # Marzo 2026: 30 reseñas buenas (5★)
        for i in range(30):
            _make_review(
                self.ent,
                texto=f'Marzo excelente {i}',
                stars=5,
                published_at=datetime(2026, 3, 2 + (i % 25), tzinfo=timezone.utc),
                dims=['envio_logistica'],
            )
        # 1 reseña sin fecha de publicación
        _make_review(self.ent, texto='Sin fecha de publicación', stars=3, published_at=None)

    def test_int13_and_int14_monthly_series_preserves_null_gaps_and_computes_delta(self):
        res = get_reputation_evolution(
            'TrendApp',
            start_date='2026-01-01',
            end_date='2026-04-01',
            granularity='month',
        )
        self.assertEqual(res['kind'], 'evolution')
        self.assertEqual(res['quality']['date_missing_count'], 1)
        periods = res['data']['periods']
        self.assertEqual(len(periods), 3)

        jan, feb, mar = periods
        self.assertEqual(jan['label'], '2026-01')
        self.assertEqual(jan['avg_predicted_stars'], 1.0)
        self.assertEqual(jan['quality'], 'ok')

        # Febrero vacío: null sin interpolación
        self.assertEqual(feb['label'], '2026-02')
        self.assertEqual(feb['n_used'], 0)
        self.assertIsNone(feb['avg_predicted_stars'])
        self.assertIsNone(feb['negative_rate_pct'])
        self.assertEqual(feb['quality'], 'empty')

        self.assertEqual(mar['label'], '2026-03')
        self.assertEqual(mar['avg_predicted_stars'], 5.0)

        # Delta entre enero (1★) y marzo (5★) = +4.0★ y -100 pp negativas
        change = res['data']['change']
        self.assertTrue(change['comparable'])
        self.assertEqual(change['avg_predicted_stars_delta'], 4.0)
        self.assertEqual(change['negative_rate_delta_pp'], -100.0)

    def test_int15_invalid_granularity_and_too_many_periods(self):
        with self.assertRaises(IntelligenceDomainError) as ctx_gran:
            get_reputation_evolution('TrendApp', start_date='2026-01-01', end_date='2026-02-01', granularity='day')
        self.assertEqual(ctx_gran.exception.code, 'invalid_granularity')

        with self.assertRaises(IntelligenceDomainError) as ctx_span:
            get_reputation_evolution('TrendApp', start_date='2020-01-01', end_date='2026-01-01', granularity='week')
        self.assertEqual(ctx_span.exception.code, 'date_range_too_large')

        # Un rango dentro de 366 días con más semanas que el límite configurado dispara too_many_periods
        with override_settings(ANALYTICS_MAX_EVOLUTION_POINTS=10):
            with self.assertRaises(IntelligenceDomainError) as ctx_pts:
                get_reputation_evolution('TrendApp', start_date='2025-06-01', end_date='2026-01-01', granularity='week')
        self.assertEqual(ctx_pts.exception.code, 'too_many_periods')
