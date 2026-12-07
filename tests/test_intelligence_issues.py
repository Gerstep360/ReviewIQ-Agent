"""Pruebas de CU-28 Problemas recurrentes (INT-08..INT-10) y CU-27 Plan de mejora (INT-11)."""

from __future__ import annotations

from datetime import datetime, timezone

from django.test import TestCase

from backend.apps.reviewiq.intelligence.improvement import build_improvement_evidence, compute_priority_score
from backend.apps.reviewiq.intelligence.recurring_issues import detect_recurring_issues
from backend.apps.reviewiq.models import Entidad
from tests.test_intelligence_aggregation import _make_review


class IntelligenceIssuesAndImprovementTests(TestCase):
    def setUp(self):
        self.ent = Entidad.objects.create(nombre='PedidosDemo', categoria='delivery', tipo_fuente='playstore')
        dt = datetime(2026, 4, 12, tzinfo=timezone.utc)
        # 5 quejas muy similares de envío tardío (1★)
        for txt in [
            'El pedido tardó dos horas en llegar y la comida llegó fría.',
            'El pedido tardó demasiado en llegar y llegó completamente fría.',
            'Demoró dos horas el envío, el pedido llegó frío y tarde.',
            'Pedido tardó casi dos horas en llegar, comida fría siempre.',
            'Tardó dos horas el pedido en llegar y todo frío.',
        ]:
            _make_review(self.ent, texto=txt, stars=1, published_at=dt, dims=['envio_logistica'])
        # 4 quejas muy similares de crash de pago (2★)
        for txt in [
            'La app se cierra al intentar pagar con tarjeta.',
            'Se cierra la app cada vez que intento pagar con tarjeta.',
            'Error al pagar con tarjeta, la app se cierra sola.',
            'Cuando quiero pagar con tarjeta la app se cierra inmediatamente.',
        ]:
            _make_review(self.ent, texto=txt, stars=2, published_at=dt, dims=['ux_bugs'])
        # 22 reseñas positivas (no deben entrar al clustering de problemas; completa n>=30)
        for i in range(22):
            _make_review(
                self.ent,
                texto=f'Excelente servicio, muy rápido y recomendable {i}',
                stars=5,
                published_at=dt,
                dims=['envio_logistica'],
            )

    def test_int08_and_int10_recurring_issues_deterministic_and_negatives_only(self):
        r1 = detect_recurring_issues('PedidosDemo', start_date='2026-04-01', end_date='2026-05-01', min_occurrences=3)
        r2 = detect_recurring_issues('PedidosDemo', start_date='2026-04-01', end_date='2026-05-01', min_occurrences=3)
        self.assertEqual(r1['kind'], 'recurring_issues')
        self.assertEqual(r1['status'], 'ok')
        # Solo las 9 negativas entran (las 4 positivas de 5★ quedan excluidas)
        self.assertEqual(r1['data']['n_negative'], 9)
        self.assertGreaterEqual(len(r1['data']['groups']), 2)
        # Determinismo total en issue_id, orden y términos
        self.assertEqual(
            [(g['issue_id'], g['count'], g['terms']) for g in r1['data']['groups']],
            [(g['issue_id'], g['count'], g['terms']) for g in r2['data']['groups']],
        )

    def test_int09_no_clusters_when_below_min_occurrences(self):
        sparse = Entidad.objects.create(nombre='SparseApp', categoria='compras', tipo_fuente='manual')
        dt = datetime(2026, 4, 15, tzinfo=timezone.utc)
        _make_review(sparse, texto='Cobro duplicado inesperado.', stars=1, published_at=dt, dims=['precio_valor'])
        _make_review(sparse, texto='Pantalla en blanco al abrir.', stars=1, published_at=dt, dims=['ux_bugs'])

        res = detect_recurring_issues('SparseApp', start_date='2026-04-01', end_date='2026-05-01', min_occurrences=3)
        self.assertEqual(res['data']['groups'], [])
        self.assertEqual(res['data']['n_unclustered'], 2)

    def test_int11_improvement_plan_priority_formula_and_playbook_traceability(self):
        self.assertEqual(compute_priority_score(0.5, 0.8), 40.0)
        res = build_improvement_evidence(
            'PedidosDemo',
            start_date='2026-04-01',
            end_date='2026-05-01',
            goal='Reducir reclamos de entregas tardías',
        )
        self.assertEqual(res['kind'], 'improvement_plan')
        self.assertEqual(res['status'], 'ok')
        priorities = res['data']['priorities']
        self.assertGreaterEqual(len(priorities), 2)
        # Orden descendente por priority_score
        scores = [p['priority_score'] for p in priorities]
        self.assertEqual(scores, sorted(scores, reverse=True))
        # Cada prioridad vincula playbook y distingue línea base vs meta propuesta
        for p in priorities:
            self.assertTrue(len(p['playbook_section_ids']) >= 1)
            self.assertIn('no garantizado', p['proposed_target']['label'].lower())
            self.assertLessEqual(p['proposed_target']['value'], p['baseline_value'])
