"""Vistas REST para ejecutar ReviewIQ-Agent, consultar su estado y auditar logs."""

from contextlib import contextmanager
import json

from django.conf import settings
from django.http import StreamingHttpResponse
from drf_spectacular.utils import OpenApiExample, extend_schema
from rest_framework import status as http_status
from rest_framework.response import Response
from rest_framework.views import APIView

from backend.api.exceptions import ModelUnavailable
from backend.api.serializers import ErrorSerializer
from backend.api.service import model_service
from backend.apps.agent.audit_service import query_agent_logs
from backend.apps.agent.llm_client import NvidiaLLMClient
from backend.apps.agent.orchestrator import ReviewIQAgent
from backend.apps.agent.serializers import (
    AgentHealthSerializer,
    AgentRunRequestSerializer,
    AgentRunResponseSerializer,
)


class _SimulatedDownPredictorService:
    """Simula caída controlada del servicio predictivo para reproducir el Caso 5 desde la web."""

    @contextmanager
    def inference(self):
        raise ModelUnavailable(
            'Simulación de fallo (Caso 5): el modelo predictivo no está disponible o el paquete falló al cargarse.'
        )
        yield  # pragma: no cover

    def metrics(self):
        raise ModelUnavailable('Simulación de fallo (Caso 5): métricas no disponibles.')


def _build_agent(simulate_prediction_failure: bool = False) -> ReviewIQAgent:
    allow_sim = getattr(settings, 'ALLOW_AGENT_FAILURE_SIMULATION', getattr(settings, 'DEBUG', False))
    if simulate_prediction_failure and allow_sim:
        return ReviewIQAgent(prediction_service=_SimulatedDownPredictorService())
    return ReviewIQAgent()


class AgentRunView(APIView):
    """POST /api/v1/agent/run/ — Ejecuta el agente IA de ReviewIQ."""

    @extend_schema(
        summary='Ejecutar ReviewIQ-Agent sobre una solicitud del usuario',
        tags=['Agente IA'],
        request=AgentRunRequestSerializer,
        responses={
            200: AgentRunResponseSerializer,
            400: ErrorSerializer,
            500: ErrorSerializer,
            503: AgentRunResponseSerializer,
        },
        examples=[
            OpenApiExample(
                'Diagnóstico de reseña (Patrón 7 + 1 + 4)',
                value={
                    'message': 'Analiza esta reseña de un cliente y dime cómo responder: "El pedido tardó dos horas, la comida llegó fría y nadie contestó en soporte."'
                },
                request_only=True,
            ),
            OpenApiExample(
                'Consulta de métricas reales (Ruta alternativa)',
                value={'message': '¿Qué métricas reales alcanza el clasificador de ReviewIQ y cómo compara con Naive Bayes?'},
                request_only=True,
            ),
        ],
    )
    def post(self, request):
        serializer = AgentRunRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        agent = _build_agent(
            simulate_prediction_failure=bool(serializer.validated_data.get('simulate_prediction_failure', False))
        )
        result = agent.run(
            message=serializer.validated_data['message'],
            history=serializer.validated_data.get('history', []),
        )
        code = (
            http_status.HTTP_503_SERVICE_UNAVAILABLE
            if result['status'] in ('prediction_error', 'llm_error')
            else http_status.HTTP_200_OK
        )
        return Response(result, status=code)


class AgentRunStreamView(APIView):
    """POST /api/v1/agent/run/stream/ — Streaming SSE en tiempo real (pensando, tools y tokens)."""

    @extend_schema(
        summary='Ejecutar ReviewIQ-Agent con streaming SSE en tiempo real',
        tags=['Agente IA'],
        request=AgentRunRequestSerializer,
    )
    def post(self, request):
        serializer = AgentRunRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        message = serializer.validated_data['message']
        history = serializer.validated_data.get('history', [])
        agent = _build_agent(
            simulate_prediction_failure=bool(serializer.validated_data.get('simulate_prediction_failure', False))
        )

        def event_stream():
            for event in agent.run_stream(message=message, history=history):
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

        resp = StreamingHttpResponse(event_stream(), content_type='text/event-stream; charset=utf-8')
        resp['Cache-Control'] = 'no-cache'
        resp['X-Accel-Buffering'] = 'no'
        return resp


class AgentHealthView(APIView):
    """GET /api/v1/agent/health/ — Verifica configuración del LLM y del predictor."""

    @extend_schema(
        summary='Estado y configuración del Agente IA',
        tags=['Agente IA'],
        responses={200: AgentHealthSerializer},
    )
    def get(self, request):
        llm_client = NvidiaLLMClient()
        predictor_ready = False
        try:
            model_service.require_predictor()
            predictor_ready = True
        except Exception:
            predictor_ready = False

        payload = {
            'status': 'ok' if (llm_client.is_configured and predictor_ready) else 'degraded',
            'llm_configured': llm_client.is_configured,
            'llm_base_url': llm_client.base_url,
            'llm_model': llm_client.model,
            'router_model': llm_client.router_model,
            'max_tool_calls': getattr(settings, 'AGENT_MAX_TOOL_CALLS', 4),
            'predictor_ready': predictor_ready,
            'model_id': model_service.model_id,
        }
        return Response(payload, status=http_status.HTTP_200_OK)


class AgentLogsView(APIView):
    """GET /api/v1/agent/logs/ — Devuelve las últimas trazas estructuradas del agente."""

    @extend_schema(
        summary='Consultar registros recientes de ejecución del Agente IA',
        tags=['Agente IA'],
    )
    def get(self, request):
        try:
            limit = max(1, min(int(request.query_params.get('limit', 15)), 50))
        except ValueError:
            limit = 15
        route = (request.query_params.get('route') or '').strip() or None
        status_filter = (request.query_params.get('status') or '').strip() or None
        run_id = (request.query_params.get('run_id') or '').strip() or None
        try:
            payload = query_agent_logs(limit=limit, route=route, status=status_filter, run_id=run_id)
        except RuntimeError as exc:
            return Response(
                {'error': {'code': 'audit_read_error', 'message': str(exc)}},
                status=http_status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response(payload, status=http_status.HTTP_200_OK)
