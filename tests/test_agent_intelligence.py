"""Pruebas de integración del agente para CU-26..CU-29, CU-21 dependencia canónica, CU-24 validación y CU-25 auditoría (INT-16..INT-20)."""

from __future__ import annotations

import json
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from backend.apps.agent.audit_service import query_agent_logs
from backend.apps.agent.orchestrator import ReviewIQAgent
from backend.apps.agent.tools import ToolValidationError, tool_fetch_and_analyze_playstore_reviews
from backend.apps.reviewiq.models import Entidad
from tests.test_agent import FakeLLMClient
from tests.test_intelligence_aggregation import _make_review


class AgentIntelligenceIntegrationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.e1 = Entidad.objects.create(nombre='AlphaDelivery', identificador_externo='com.alphadelivery', categoria='delivery', tipo_fuente='playstore')
        self.e2 = Entidad.objects.create(nombre='BetaDelivery', identificador_externo='com.betadelivery', categoria='delivery', tipo_fuente='playstore')
        dt1 = datetime(2026, 2, 10, tzinfo=timezone.utc)
        dt2 = datetime(2026, 3, 15, tzinfo=timezone.utc)
        for i in range(6):
            _make_review(self.e1, texto=f'Entrega muy rápida y comida caliente {i}', stars=5, published_at=dt1, dims=['envio_logistica'])
            _make_review(self.e1, texto=f'Excelente atención al cliente {i}', stars=5, published_at=dt2, dims=['atencion_cliente'])
        for i in range(6):
            _make_review(self.e2, texto='El pedido tardó dos horas y llegó frío.', stars=1, published_at=dt1, dims=['envio_logistica'])
            _make_review(self.e2, texto='La app se cierra al pagar con tarjeta.', stars=1, published_at=dt2, dims=['ux_bugs'])

    def test_int16_agent_orchestrates_all_four_intelligence_routes(self):
        # 1. CU-26 competitor_comparison
        llm_cmp = FakeLLMClient(
            router_decision={
                'route': 'competitor_comparison',
                'reason': 'Comparación entre dos entidades.',
                'entity_names': ['AlphaDelivery', 'BetaDelivery'],
                'start_date': '2026-02-01',
                'end_date': '2026-04-01',
            },
            tool_rounds=[
                [{
                    'id': 'cmp1',
                    'name': 'compare_entity_reputation',
                    'arguments': {
                        'entities': ['AlphaDelivery', 'BetaDelivery'],
                        'start_date': '2026-02-01',
                        'end_date': '2026-04-01',
                    },
                }]
            ],
            final_text='Resumen competitivo basado en analytics.',
        )
        res_cmp = ReviewIQAgent(llm_client=llm_cmp, persist_logs=False).run('Compara AlphaDelivery vs BetaDelivery')
        self.assertEqual(res_cmp['status'], 'ok')
        self.assertEqual(res_cmp['route'], 'competitor_comparison')
        self.assertEqual(res_cmp['analytics']['kind'], 'comparison')
        self.assertEqual(res_cmp['trace']['analytics_meta']['kind'], 'comparison')

        # 2. CU-28 recurring_issues
        llm_iss = FakeLLMClient(
            router_decision={
                'route': 'recurring_issues',
                'reason': 'Detección de problemas recurrentes.',
                'entity_name': 'BetaDelivery',
                'start_date': '2026-02-01',
                'end_date': '2026-04-01',
            },
            tool_rounds=[],  # Fuerza fallback determinista (INT-18)
            final_text='Problemas recurrentes detectados.',
        )
        res_iss = ReviewIQAgent(llm_client=llm_iss, persist_logs=False).run('Detecta problemas recurrentes de BetaDelivery')
        self.assertEqual(res_iss['status'], 'ok')
        self.assertEqual(res_iss['analytics']['kind'], 'recurring_issues')
        self.assertGreaterEqual(len(res_iss['analytics']['data']['groups']), 2)

        # 3. CU-27 improvement_plan
        llm_imp = FakeLLMClient(
            router_decision={
                'route': 'improvement_plan',
                'reason': 'Plan de mejora.',
                'entity_name': 'BetaDelivery',
                'start_date': '2026-02-01',
                'end_date': '2026-04-01',
                'goal': 'Mejorar entregas',
            },
            tool_rounds=[],  # Fallback determinista
            final_text='Plan priorizado.',
        )
        res_imp = ReviewIQAgent(llm_client=llm_imp, persist_logs=False).run('Genera plan de mejora para BetaDelivery')
        self.assertEqual(res_imp['status'], 'ok')
        self.assertEqual(res_imp['analytics']['kind'], 'improvement_plan')
        self.assertGreaterEqual(len(res_imp['analytics']['data']['priorities']), 1)

        # 4. CU-29 reputation_evolution
        llm_evo = FakeLLMClient(
            router_decision={
                'route': 'reputation_evolution',
                'reason': 'Evolución mensual.',
                'entity_name': 'AlphaDelivery',
                'start_date': '2026-02-01',
                'end_date': '2026-04-01',
                'granularity': 'month',
            },
            tool_rounds=[],  # Fallback determinista
            final_text='Evolución mensual verificada.',
        )
        res_evo = ReviewIQAgent(llm_client=llm_evo, persist_logs=False).run('Evolución mensual de AlphaDelivery')
        self.assertEqual(res_evo['status'], 'ok')
        self.assertEqual(res_evo['analytics']['kind'], 'evolution')
        self.assertEqual(len(res_evo['analytics']['data']['periods']), 2)

    def test_int17_cu21_enforces_canonical_prediction_over_llm_tampered_args(self):
        review = 'El pedido tardó dos horas, la comida llegó fría y nadie respondió.'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'review_diagnosis',
                'reason': 'Diagnóstico de reseña.',
                'review_text': review,
            },
            tool_rounds=[
                [{'id': 'c1', 'name': 'predict_review_stars', 'arguments': {'text': review}}],
                [
                    {
                        'id': 'c2',
                        'name': 'analyze_review_dimensions',
                        # El LLM intenta falsificar stars=5 aunque el predictor real prediga 1★
                        'arguments': {'text': review, 'stars': 5, 'probabilities': {'1': 0.0, '2': 0.0, '3': 0.0, '4': 0.0, '5': 1.0}},
                    },
                    {
                        'id': 'c3',
                        'name': 'retrieve_response_playbook',
                        'arguments': {'stars': 5, 'dimensions': []},
                    },
                ],
            ],
            final_text='Diagnóstico con datos canónicos.',
        )
        res = ReviewIQAgent(llm_client=fake_llm, persist_logs=False).run(review)
        real_stars = res['prediction']['stars']
        # Verificar que las llamadas registradas recibieron las estrellas reales, no el 5 falsificado
        dim_call = [tc for tc in res['trace']['tool_calls'] if tc['tool'] == 'analyze_review_dimensions'][0]
        pb_call = [tc for tc in res['trace']['tool_calls'] if tc['tool'] == 'retrieve_response_playbook'][0]
        self.assertEqual(dim_call['arguments']['stars'], real_stars)
        self.assertEqual(pb_call['arguments']['stars'], real_stars)

    def test_int18_ambiguous_entity_returns_need_more_info_with_candidates(self):
        llm = FakeLLMClient(
            router_decision={
                'route': 'recurring_issues',
                'reason': 'Consulta ambigua sobre Delivery.',
                'entity_name': 'Delivery',
            },
            tool_rounds=[],
            final_text='No debería llegar aquí.',
        )
        res = ReviewIQAgent(llm_client=llm, persist_logs=False).run('Problemas recurrentes de Delivery')
        self.assertEqual(res['status'], 'need_more_info')
        self.assertIsNone(res['analytics'])
        self.assertIn('AlphaDelivery', res['answer'])
        self.assertIn('BetaDelivery', res['answer'])

    def test_int19_audit_service_filters_and_redacts_secrets_and_corrupt_lines(self):
        with tempfile.TemporaryDirectory() as tmp:
            log_file = Path(tmp) / 'agent_runs.jsonl'
            lines = [
                json.dumps({
                    'run_id': 'run-1',
                    'route': 'competitor_comparison',
                    'final_status': 'ok',
                    'input_message': 'Secret nvapi-abc12345678901234567890 leaked',
                }),
                '{corrupted json line',
                json.dumps({
                    'run_id': 'run-2',
                    'route': 'review_diagnosis',
                    'final_status': 'prediction_error',
                    'input_message': 'Bearer tok_secret_value_12345',
                }),
            ]
            log_file.write_text('\n'.join(lines) + '\n', encoding='utf-8')
            with override_settings(AGENT_LOG_FILE=log_file):
                result = query_agent_logs(limit=10, route='competitor_comparison')
                self.assertEqual(result['count'], 1)
                self.assertEqual(result['logs'][0]['run_id'], 'run-1')
                self.assertNotIn('nvapi-abc12345678901234567890', result['logs'][0]['input_message'])
                self.assertIn('[REDACTED]', result['logs'][0]['input_message'])
                self.assertTrue(any('ignored_malformed_lines:1' in w for w in result['warnings']))

                # Endpoint REST
                resp = self.client.get('/api/v1/agent/logs/?status=prediction_error')
                self.assertEqual(resp.status_code, 200)
                body = resp.json()
                self.assertEqual(body['count'], 1)
                self.assertEqual(body['logs'][0]['run_id'], 'run-2')
                self.assertNotIn('tok_secret_value_12345', body['logs'][0]['input_message'])

    def test_int20_cu24_rejects_invalid_package_id_urls(self):
        with self.assertRaises(ToolValidationError):
            tool_fetch_and_analyze_playstore_reviews('https://play.google.com/store/apps/details?id=com.whatsapp')
        with self.assertRaises(ToolValidationError):
            tool_fetch_and_analyze_playstore_reviews('invalid package with spaces')
