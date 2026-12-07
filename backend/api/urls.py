from django.urls import path, re_path
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import NotFound
from rest_framework.views import APIView

from backend.apps.agent.views import AgentHealthView, AgentLogsView, AgentRunStreamView, AgentRunView
from backend.apps.analytics.views import HealthView, MetricsView, TraceView
from backend.apps.predictions.views import BatchPredictView, PredictView
from backend.apps.reviewiq.views import (
    EntityListView,
    EntityDetailView,
    EntityDiagnosticView,
    EntityReviewsView,
    VersusComparisonView,
    SyncPlayStoreView,
    SearchPlayStoreView,
    LoginView,
    RegisterView,
)

app_name = 'api'


@extend_schema(exclude=True)
class UnknownRouteView(APIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        raise NotFound()


urlpatterns = [
    # Rutas originales de predicción y analítica
    re_path(r'^health/?$', HealthView.as_view(), name='health'),
    re_path(r'^predict/batch/?$', BatchPredictView.as_view(), name='predict-batch'),
    re_path(r'^predict/?$', PredictView.as_view(), name='predict'),
    re_path(r'^metrics/?$', MetricsView.as_view(), name='metrics'),
    re_path(r'^nlp/trace/?$', TraceView.as_view(), name='nlp-trace'),

    # Rutas del módulo de Diagnóstico y Reputación (ReviewIQ)
    path('reputation/entities/', EntityListView.as_view(), name='reputation-entities'),
    path('reputation/entities/<uuid:entidad_id>/', EntityDetailView.as_view(), name='reputation-entity-detail'),
    path('reputation/entities/<uuid:entidad_id>/diagnostic/', EntityDiagnosticView.as_view(), name='reputation-diagnostic'),
    path('reputation/entities/<uuid:entidad_id>/reviews/', EntityReviewsView.as_view(), name='reputation-reviews'),
    path('reputation/versus/', VersusComparisonView.as_view(), name='reputation-versus'),
    path('reputation/sync/playstore/', SyncPlayStoreView.as_view(), name='reputation-sync-playstore'),
    path('reputation/search/playstore/', SearchPlayStoreView.as_view(), name='reputation-search-playstore'),

    # Rutas de Autenticación (Admin y Usuarios)
    path('reputation/auth/login/', LoginView.as_view(), name='reputation-auth-login'),
    path('reputation/auth/register/', RegisterView.as_view(), name='reputation-auth-register'),

    # Rutas del Agente IA (ReviewIQ-Agent)
    re_path(r'^agent/run/stream/?$', AgentRunStreamView.as_view(), name='agent-run-stream'),
    re_path(r'^agent/run/?$', AgentRunView.as_view(), name='agent-run'),
    re_path(r'^agent/health/?$', AgentHealthView.as_view(), name='agent-health'),
    re_path(r'^agent/logs/?$', AgentLogsView.as_view(), name='agent-logs'),

    # Captura de rutas desconocidas (siempre debe ir al final)
    re_path(r'^.*$', UnknownRouteView.as_view()),
]