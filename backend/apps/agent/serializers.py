"""Serializadores de entrada y salida para la API de ReviewIQ-Agent."""

from django.conf import settings
from rest_framework import serializers

from backend.api.serializers import StrictObjectSerializer


class HistoryTurnSerializer(StrictObjectSerializer):
    role = serializers.ChoiceField(choices=['user', 'assistant'])
    content = serializers.CharField(max_length=6000, trim_whitespace=True, allow_blank=True)


class AgentRunRequestSerializer(StrictObjectSerializer):
    message = serializers.CharField(
        max_length=getattr(settings, 'REVIEWIQ_MAX_TEXT_LENGTH', 3000),
        trim_whitespace=False,
        error_messages={
            'required': 'El campo message es obligatorio.',
            'blank': 'El mensaje no puede estar vacío.',
            'max_length': 'El mensaje supera el límite máximo permitido.',
        },
    )
    history = HistoryTurnSerializer(many=True, required=False, default=list)
    simulate_prediction_failure = serializers.BooleanField(required=False, default=False)

    def validate_message(self, value: str) -> str:
        if not value or not value.strip():
            raise serializers.ValidationError('El mensaje no puede estar vacío ni contener solo espacios.')
        if '\0' in value:
            raise serializers.ValidationError('El mensaje contiene caracteres nulos no permitidos.')
        return value.strip()


class AgentRunResponseSerializer(serializers.Serializer):
    run_id = serializers.CharField()
    status = serializers.ChoiceField(
        choices=['ok', 'need_more_info', 'out_of_scope', 'prediction_error', 'llm_error']
    )
    route = serializers.CharField(allow_null=True)
    patterns_activated = serializers.ListField(child=serializers.CharField())
    answer = serializers.CharField()
    prediction = serializers.JSONField(allow_null=True)
    dimensions = serializers.JSONField(allow_null=True)
    playbook = serializers.JSONField(allow_null=True)
    metrics = serializers.JSONField(allow_null=True)
    entity_reputation = serializers.JSONField(allow_null=True)
    playstore_search = serializers.JSONField(allow_null=True, required=False)
    playstore_reviews = serializers.JSONField(allow_null=True, required=False)
    catalog_reviews = serializers.JSONField(allow_null=True, required=False)
    analytics = serializers.JSONField(allow_null=True, required=False)
    trace = serializers.JSONField()


class AgentHealthSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=['ok', 'degraded'])
    llm_configured = serializers.BooleanField()
    llm_base_url = serializers.CharField()
    llm_model = serializers.CharField()
    router_model = serializers.CharField()
    max_tool_calls = serializers.IntegerField()
    predictor_ready = serializers.BooleanField()
    model_id = serializers.CharField(allow_null=True)
