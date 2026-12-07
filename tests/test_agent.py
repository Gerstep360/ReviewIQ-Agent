"""Pruebas automatizadas de ReviewIQ-Agent cubriendo los 5 escenarios obligatorios,
validación de entradas, límites de herramientas y registro estructurado.

Ejecutar con:
    python manage.py test tests.test_agent
"""

from __future__ import annotations

from contextlib import contextmanager
from unittest.mock import patch

from django.test import SimpleTestCase
from rest_framework.test import APIClient

from backend.api.exceptions import ModelUnavailable
from backend.apps.agent.orchestrator import ReviewIQAgent


class FakeLLMClient:
    """Cliente LLM determinista para verificar orquestación, herramientas y límites sin red."""

    def __init__(self, router_decision: dict, tool_rounds: list[list[dict]] | None = None, final_text: str = 'Respuesta sintetizada.'):
        self.router_decision = router_decision
        self.tool_rounds = list(tool_rounds or [])
        self.final_text = final_text
        self.model = 'fake/nemotron-test'
        self.router_model = 'fake/nemotron-test'
        self.base_url = 'https://integrate.api.nvidia.com/v1'
        self.is_configured = True

    def complete_json(self, messages, **kwargs):
        return dict(self.router_decision), {'model': self.router_model, 'duration_ms': 12.0}

    def complete_with_tools(self, messages, tools, **kwargs):
        calls = self.tool_rounds.pop(0) if self.tool_rounds else []
        return {'content': '' if calls else 'TOOLS_COMPLETED', 'tool_calls': calls}, {
            'model': self.model,
            'duration_ms': 15.0,
        }

    def complete_text(self, messages, **kwargs):
        return self.final_text, {'model': self.model, 'duration_ms': 18.0}


class FailingPredictionService:
    """Simula la indisponibilidad del modelo predictivo del primer parcial (Caso 5)."""

    @contextmanager
    def inference(self):
        raise ModelUnavailable('El paquete del modelo no está disponible (simulación de caída).')
        yield  # pragma: no cover

    def metrics(self):
        raise ModelUnavailable('El paquete del modelo no está disponible (simulación de caída).')


class ReviewIQAgentTests(SimpleTestCase):
    def setUp(self):
        self.client = APIClient()

    def test_case1_nominal_uses_real_first_partial_predictor(self):
        review = 'El pedido tardó dos horas en llegar, la comida llegó fría y nadie respondió en soporte.'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'review_diagnosis',
                'reason': 'El usuario entregó una reseña comercial negativa para diagnosticar.',
                'review_text': review,
                'entity_name': None,
                'clarification_question': None,
                'direct_response': None,
            },
            tool_rounds=[
                [{'id': 'c1', 'name': 'predict_review_stars', 'arguments': {'text': review}}],
                [
                    {
                        'id': 'c2',
                        'name': 'analyze_review_dimensions',
                        'arguments': {'text': review},
                    },
                    {
                        'id': 'c3',
                        'name': 'retrieve_response_playbook',
                        'arguments': {'stars': 1, 'dimensions': ['envio_logistica', 'calidad_producto', 'atencion_cliente']},
                    },
                ],
            ],
            final_text='Diagnóstico real completado con SEC-SEV-CRITICO y borrador de respuesta.',
        )
        agent = ReviewIQAgent(llm_client=fake_llm, persist_logs=False)
        res = agent.run(f'Analiza esta reseña: "{review}"')

        self.assertEqual(res['status'], 'ok')
        self.assertEqual(res['route'], 'review_diagnosis')
        self.assertIn('Patrón 7 · Router y especialistas', res['patterns_activated'])
        self.assertIn('Patrón 1 · Tool use', res['patterns_activated'])
        self.assertIn('Patrón 4 · Prompt chaining', res['patterns_activated'])
        # Predicción real del modelo del primer parcial
        self.assertIsNotNone(res['prediction'])
        self.assertIn(res['prediction']['stars'], (1, 2, 3, 4, 5))
        self.assertAlmostEqual(sum(res['prediction']['probabilities'].values()), 1.0, places=4)
        self.assertTrue(res['prediction']['model_id'].startswith('reviewiq-'))
        # Dimensiones y playbook reales
        self.assertIn('envio_logistica', res['dimensions']['dimensiones_detectadas'])
        self.assertIn('atencion_cliente', res['dimensions']['dimensiones_detectadas'])
        self.assertIsNotNone(res['playbook'])
        self.assertEqual(res['trace']['tool_calls_count'], 3)
        self.assertEqual(res['trace']['errors'], [])

    def test_case2_alternative_route_reputation_consult_metrics(self):
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'reputation_consult',
                'reason': 'Consulta de métricas reales del clasificador, sin reseña libre.',
                'review_text': None,
                'entity_name': None,
                'clarification_question': None,
                'direct_response': None,
            },
            tool_rounds=[
                [{'id': 'm1', 'name': 'get_model_metrics', 'arguments': {}}],
            ],
            final_text='El modelo LogisticRegression alcanza macro-F1 0.5131 y accuracy 0.5154 en test.',
        )
        agent = ReviewIQAgent(llm_client=fake_llm, persist_logs=False)
        res = agent.run('¿Qué métricas reales alcanza el clasificador de ReviewIQ?')

        self.assertEqual(res['status'], 'ok')
        self.assertEqual(res['route'], 'reputation_consult')
        self.assertIsNone(res['prediction'])
        self.assertIsNotNone(res['metrics'])
        self.assertGreater(res['metrics']['macro_f1'], 0.0)
        self.assertEqual(res['trace']['tool_calls'][0]['tool'], 'get_model_metrics')
        self.assertIn('Patrón 4 · Prompt chaining', res['patterns_activated'])

    def test_case3_incomplete_request_asks_for_more_info(self):
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'need_more_info',
                'reason': 'Falta el texto de la reseña comercial a clasificar.',
                'review_text': None,
                'entity_name': None,
                'clarification_question': 'Por favor comparte el texto exacto de la reseña del cliente para poder analizarla.',
                'direct_response': None,
            }
        )
        agent = ReviewIQAgent(llm_client=fake_llm, persist_logs=False)
        res = agent.run('Clasifica la reseña y redacta una respuesta.')

        self.assertEqual(res['status'], 'need_more_info')
        self.assertEqual(res['route'], 'need_more_info')
        self.assertEqual(res['trace']['tool_calls_count'], 0)
        self.assertIn('texto', res['answer'].lower())

    def test_case3_guardrail_blocks_meta_request_even_if_llm_picks_review_diagnosis(self):
        prompt = 'Por favor clasifica la reseña de Google Play de mi app y redacta una respuesta del desarrollador.'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'review_diagnosis',
                'reason': 'Error simulado del LLM copiando la instrucción.',
                'review_text': prompt,
                'entity_name': None,
            }
        )
        agent = ReviewIQAgent(llm_client=fake_llm, persist_logs=False)
        res = agent.run(prompt)

        self.assertEqual(res['status'], 'need_more_info')
        self.assertEqual(res['route'], 'need_more_info')
        self.assertEqual(res['trace']['tool_calls_count'], 0)
        self.assertIsNone(res['prediction'])

    def test_natural_app_reviews_query_auto_routes_to_playstore_ops(self):
        prompt = 'analiza los comentarios de clash of clans'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'need_more_info',
                'reason': 'El router dudó sin palabras clave.',
                'entity_name': 'Clash of Clans',
                'clarification_question': '¿Deseas playstore_ops?',
            },
            tool_rounds=[],
            final_text='Análisis listo.',
        )
        agent = ReviewIQAgent(llm_client=fake_llm, persist_logs=False)
        res = agent.run(prompt)
        self.assertEqual(res['route'], 'playstore_ops')
        self.assertEqual(res['status'], 'ok')

    def test_case4_out_of_scope_request_rejected_cleanly(self):
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'out_of_scope',
                'reason': 'Solicitud culinaria ajena al dominio de análisis de reseñas.',
                'review_text': None,
                'entity_name': None,
                'clarification_question': None,
                'direct_response': 'Lo siento, esa consulta está fuera del alcance de ReviewIQ-Agent.',
            }
        )
        agent = ReviewIQAgent(llm_client=fake_llm, persist_logs=False)
        res = agent.run('Dame una receta de pasta carbonara.')

        self.assertEqual(res['status'], 'out_of_scope')
        self.assertEqual(res['route'], 'out_of_scope')
        self.assertEqual(res['trace']['tool_calls_count'], 0)
        self.assertIn('fuera del alcance', res['answer'].lower())

    def test_case5_prediction_service_failure_logged_and_handled(self):
        review = 'La app se cierra cada vez que intento pagar.'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'review_diagnosis',
                'reason': 'Reseña válida sobre fallos en la aplicación.',
                'review_text': review,
                'entity_name': None,
                'clarification_question': None,
                'direct_response': None,
            },
            tool_rounds=[
                [{'id': 'c1', 'name': 'predict_review_stars', 'arguments': {'text': review}}],
            ],
        )
        agent = ReviewIQAgent(
            llm_client=fake_llm,
            prediction_service=FailingPredictionService(),
            persist_logs=False,
        )
        res = agent.run(review)

        self.assertEqual(res['status'], 'prediction_error')
        self.assertIsNone(res['prediction'])
        self.assertEqual(len(res['trace']['errors']), 1)
        self.assertEqual(res['trace']['errors'][0]['code'], 'model_unavailable')
        self.assertIn('no está disponible', res['answer'].lower())

    def test_max_tool_calls_limit_is_enforced(self):
        review = 'Buena atención pero el envío tardó.'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'review_diagnosis',
                'reason': 'Reseña para prueba de límite.',
                'review_text': review,
                'entity_name': None,
                'clarification_question': None,
                'direct_response': None,
            },
            tool_rounds=[
                [
                    {'id': 'c1', 'name': 'predict_review_stars', 'arguments': {'text': review}},
                    {'id': 'c2', 'name': 'retrieve_response_playbook', 'arguments': {'stars': 3, 'dimensions': []}},
                    {'id': 'c3', 'name': 'retrieve_response_playbook', 'arguments': {'stars': 3, 'dimensions': []}},
                ]
            ],
            final_text='Respuesta con límite aplicado.',
        )
        agent = ReviewIQAgent(llm_client=fake_llm, max_tool_calls=2, persist_logs=False)
        res = agent.run(review)

        self.assertLessEqual(res['trace']['tool_calls_count'], 2)
        self.assertTrue(
            any(err['code'] == 'max_tool_calls_reached' for err in res['trace']['errors'])
        )

    def test_rest_endpoint_validates_empty_message_and_returns_503_on_predictor_failure(self):
        bad = self.client.post('/api/v1/agent/run/', {'message': '   '}, format='json')
        self.assertEqual(bad.status_code, 400)

        review = 'El producto llegó dañado.'
        fake_llm = FakeLLMClient(
            router_decision={
                'route': 'review_diagnosis',
                'reason': 'Reseña válida.',
                'review_text': review,
                'entity_name': None,
                'clarification_question': None,
                'direct_response': None,
            },
            tool_rounds=[
                [{'id': 'c1', 'name': 'predict_review_stars', 'arguments': {'text': review}}],
            ],
        )
        with patch(
            'backend.apps.agent.views.ReviewIQAgent',
            return_value=ReviewIQAgent(
                llm_client=fake_llm,
                prediction_service=FailingPredictionService(),
                persist_logs=False,
            ),
        ):
            failed = self.client.post('/api/v1/agent/run/', {'message': review}, format='json')
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(failed.json()['status'], 'prediction_error')
