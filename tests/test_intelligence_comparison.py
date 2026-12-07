"""Pruebas de CU-26 Comparación competitiva (INT-05..INT-07)."""

from __future__ import annotations

from datetime import datetime, timezone

from django.test import TestCase

from backend.apps.reviewiq.intelligence.comparison import compare_entities
from backend.apps.reviewiq.intelligence.contracts import IntelligenceDomainError
from backend.apps.reviewiq.models import Entidad
from tests.test_intelligence_aggregation import _make_review


class IntelligenceComparisonTests(TestCase):
    def setUp(self):
        self.e1 = Entidad.objects.create(nombre='FastFoodGo', identificador_externo='com.fastfoodgo', categoria='delivery', tipo_fuente='playstore')
        self.e2 = Entidad.objects.create(nombre='QuickBite', identificador_externo='com.quickbite', categoria='delivery', tipo_fuente='playstore')
        self.e3 = Entidad.objects.create(nombre='OtherBank', identificador_externo='manual.otherbank', categoria='banca_finanzas', tipo_fuente='manual')
        dt = datetime(2026, 4, 15, tzinfo=timezone.utc)
        for i in range(30):
            _make_review(
                self.e1,
                texto=f'Entrega rápida y excelente comida {i}',
                stars=5,
                published_at=dt,
                dims=['envio_logistica', 'calidad_producto'],
            )
        for i in range(30):
            _make_review(
                self.e2,
                texto=f'El envío tardó demasiado y la app se traba {i}',
                stars=1,
                published_at=dt,
                dims=['envio_logistica', 'ux_bugs'],
            )

    def test_int05_validation_entity_count_and_duplicates(self):
        with self.assertRaises(IntelligenceDomainError) as ctx:
            compare_entities(['FastFoodGo'])
        self.assertEqual(ctx.exception.code, 'insufficient_entities')

        with self.assertRaises(IntelligenceDomainError) as ctx_dup:
            compare_entities(['FastFoodGo', 'FastFoodGo'])
        self.assertEqual(ctx_dup.exception.code, 'insufficient_entities')

        e4 = Entidad.objects.create(nombre='Extra1', identificador_externo='com.extra1', categoria='delivery', tipo_fuente='playstore')
        e5 = Entidad.objects.create(nombre='Extra2', identificador_externo='com.extra2', categoria='delivery', tipo_fuente='playstore')
        with self.assertRaises(IntelligenceDomainError) as ctx_many:
            compare_entities(['FastFoodGo', 'QuickBite', 'OtherBank', e4.nombre, e5.nombre])
        self.assertEqual(ctx_many.exception.code, 'too_many_entities')

    def test_int06_comparison_metrics_deltas_and_null_dimensions(self):
        res = compare_entities(
            ['FastFoodGo', 'QuickBite'],
            start_date='2026-04-01',
            end_date='2026-05-01',
        )
        self.assertEqual(res['kind'], 'comparison')
        self.assertEqual(res['status'], 'ok')
        self.assertEqual(res['quality']['n_used'], 60)
        self.assertEqual(len(res['data']['entities']), 2)

        by_name = {e['nombre']: e for e in res['data']['entities']}
        fast = by_name['FastFoodGo']
        quick = by_name['QuickBite']
        self.assertEqual(fast['metrics']['avg_predicted_stars'], 5.0)
        self.assertEqual(quick['metrics']['avg_predicted_stars'], 1.0)

        # precio_valor no tuvo menciones en ninguna entidad -> score_100 debe ser None
        precio_first = [d for d in fast['metrics']['dimensions'] if d['dimension'] == 'precio_valor'][0]
        self.assertIsNone(precio_first['score_100'])
        self.assertEqual(precio_first['badge'], 'gris')

        # Delta global debe ser +-4.0 estrellas según orden determinista por UUID
        global_diff = [d for d in res['data']['differences'] if d['dimension'] == 'global'][0]
        self.assertEqual(abs(global_diff['delta_a_minus_b']), 4.0)

    def test_int07_empty_entity_and_heterogeneous_notes(self):
        res = compare_entities(
            ['FastFoodGo', 'OtherBank'],
            start_date='2026-04-01',
            end_date='2026-05-01',
        )
        self.assertEqual(res['status'], 'partial_data')
        self.assertTrue(any('insufficient_data' in w for w in res['quality']['warnings']))
        self.assertGreaterEqual(len(res['data']['comparability_notes']), 2)
