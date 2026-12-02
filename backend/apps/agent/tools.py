"""Herramientas (Tools) reales y validadas para ReviewIQ-Agent.

Expone el servicio predictivo original del primer parcial (`model_service`),
el motor de dimensiones (`dimensions.py`), las métricas reales, la reputación
de entidades registradas y el playbook operativo comercial.
"""

from __future__ import annotations

import time
from typing import Any

from django.conf import settings

from backend.api.exceptions import ModelBusy, ModelUnavailable
from backend.api.service import model_service
from backend.apps.agent.playbook import lookup_playbook
from backend.apps.reviewiq.dimensions import calcular_semaforo_entidad, puntuar_dimensiones
from backend.apps.reviewiq.models import DiagnosticoIQ, Entidad

VALID_DIMENSIONS = {
    'atencion_cliente',
    'envio_logistica',
    'calidad_producto',
    'precio_valor',
    'ux_bugs',
}

DIMENSION_LABELS = {
    'atencion_cliente': 'Atención al Cliente',
    'envio_logistica': 'Envío y Logística',
    'calidad_producto': 'Calidad de Producto/Servicio',
    'precio_valor': 'Precio y Valor',
    'ux_bugs': 'Estabilidad y UX/Bugs',
}


class ToolValidationError(ValueError):
    """Error de validación de argumentos antes de invocar una herramienta."""


class PredictionServiceFailure(RuntimeError):
    """Error controlado cuando falla o no está disponible el modelo del primer parcial."""

    def __init__(self, message: str, code: str = 'model_unavailable'):
        super().__init__(message)
        self.code = code


# ==============================================================================
# Esquemas OpenAI Function Calling para cada herramienta
# ==============================================================================

TOOL_SCHEMAS: dict[str, dict[str, Any]] = {
    'predict_review_stars': {
        'type': 'function',
        'function': {
            'name': 'predict_review_stars',
            'description': (
                'Ejecuta el modelo clasificador real de ReviewIQ del primer parcial '
                '(TF-IDF + LogisticRegression) sobre una reseña comercial en español '
                'para predecir una calificación de 1 a 5 estrellas y su distribución de probabilidades.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'text': {
                        'type': 'string',
                        'description': 'Texto exacto de la reseña comercial en español (1 a 3000 caracteres).',
                    }
                },
                'required': ['text'],
                'additionalProperties': False,
            },
        },
    },
    'analyze_review_dimensions': {
        'type': 'function',
        'function': {
            'name': 'analyze_review_dimensions',
            'description': (
                'Analiza una reseña junto con las estrellas y probabilidades reales predichas '
                'para identificar qué dimensiones operativas están afectadas '
                '(atencion_cliente, envio_logistica, calidad_producto, precio_valor, ux_bugs) '
                'y calcular el impacto de sentimiento.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'text': {'type': 'string', 'description': 'Texto exacto de la reseña.'},
                    'stars': {
                        'type': 'integer',
                        'minimum': 1,
                        'maximum': 5,
                        'description': 'Estrellas predichas por predict_review_stars (1 a 5).',
                    },
                    'probabilities': {
                        'type': 'object',
                        'description': 'Mapa de probabilidades por clase {"1": float, ..., "5": float}.',
                    },
                },
                'required': ['text', 'stars', 'probabilities'],
                'additionalProperties': False,
            },
        },
    },
    'retrieve_response_playbook': {
        'type': 'function',
        'function': {
            'name': 'retrieve_response_playbook',
            'description': (
                'Recupera las secciones oficiales del playbook de respuesta comercial y '
                'escalamiento según la severidad (estrellas 1-5) y las dimensiones detectadas.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'stars': {
                        'type': 'integer',
                        'minimum': 1,
                        'maximum': 5,
                        'description': 'Nivel de estrellas (1 a 5).',
                    },
                    'dimensions': {
                        'type': 'array',
                        'items': {'type': 'string'},
                        'description': 'Lista de dimensiones comerciales detectadas.',
                    },
                },
                'required': ['stars'],
                'additionalProperties': False,
            },
        },
    },
    'get_model_metrics': {
        'type': 'function',
        'function': {
            'name': 'get_model_metrics',
            'description': (
                'Consulta las métricas reales congeladas del clasificador de ReviewIQ '
                '(macro-F1, accuracy, MAE en estrellas, F1 por clase y comparación entre '
                'LogisticRegression y MultinomialNB).'
            ),
            'parameters': {
                'type': 'object',
                'properties': {},
                'additionalProperties': False,
            },
        },
    },
    'get_entity_reputation': {
        'type': 'function',
        'function': {
            'name': 'get_entity_reputation',
            'description': (
                'Consulta el catálogo de aplicaciones/negocios registrados en ReviewIQ y '
                'calcula el semáforo de 5 dimensiones si la entidad existe en la base de datos.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'entity_name': {
                        'type': 'string',
                        'description': 'Nombre parcial o completo de la aplicación/empresa (opcional; vacío lista el catálogo).',
                    }
                },
                'additionalProperties': False,
            },
        },
    },
}


def get_tool_schemas(tool_names: list[str]) -> list[dict[str, Any]]:
    return [TOOL_SCHEMAS[name] for name in tool_names if name in TOOL_SCHEMAS]


# ==============================================================================
# Validaciones y ejecución real de herramientas
# ==============================================================================

def _validate_review_text(text: Any) -> str:
    if not isinstance(text, str):
        raise ToolValidationError('El argumento "text" debe ser una cadena de texto.')
    cleaned = text.strip()
    if not cleaned:
        raise ToolValidationError('El argumento "text" no puede estar vacío.')
    if '\0' in cleaned:
        raise ToolValidationError('El argumento "text" contiene caracteres nulos no permitidos.')
    max_len = getattr(settings, 'REVIEWIQ_MAX_TEXT_LENGTH', 3000)
    if len(cleaned) > max_len:
        raise ToolValidationError(f'El texto excede el máximo permitido de {max_len} caracteres.')
    return cleaned


def _validate_stars(stars: Any) -> int:
    if isinstance(stars, bool) or not isinstance(stars, int) or not (1 <= stars <= 5):
        raise ToolValidationError('El argumento "stars" debe ser un entero entre 1 y 5.')
    return stars


def tool_predict_review_stars(text: Any, prediction_service=None) -> dict[str, Any]:
    """Tool real conectada a `model_service.inference()` del primer parcial."""
    cleaned = _validate_review_text(text)
    service = prediction_service if prediction_service is not None else model_service
    try:
        with service.inference() as predictor:
            started = time.perf_counter()
            raw = predictor.predict([cleaned])[0]
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            if raw.get('model_id') != predictor.manifest['model_id']:
                raise PredictionServiceFailure(
                    'La predicción devuelta no coincide con el modelo activo.',
                    code='model_mismatch',
                )
    except PredictionServiceFailure:
        raise
    except ModelBusy as exc:
        raise PredictionServiceFailure(str(exc.detail), code='model_busy') from exc
    except ModelUnavailable as exc:
        raise PredictionServiceFailure(str(exc.detail), code='model_unavailable') from exc
    except Exception as exc:
        raise PredictionServiceFailure(
            f'Error interno en el servicio de predicción: {type(exc).__name__}.',
            code='prediction_error',
        ) from exc

    return {
        'stars': int(raw['stars']),
        'label': int(raw['stars']) - 1,
        'probabilities': {str(k): round(float(v), 6) for k, v in raw['probabilities'].items()},
        'model_id': str(raw['model_id']),
        'inference_ms': elapsed_ms,
        'experimental': bool(raw['experimental']),
    }


def tool_analyze_review_dimensions(
    text: Any,
    stars: Any,
    probabilities: Any,
) -> dict[str, Any]:
    """Tool conectada a `backend/apps/reviewiq/dimensions.py`."""
    cleaned = _validate_review_text(text)
    valid_stars = _validate_stars(stars)
    if not isinstance(probabilities, dict):
        raise ToolValidationError('El argumento "probabilities" debe ser un objeto JSON.')

    normalized_probs = {}
    for key in ('1', '2', '3', '4', '5'):
        val = probabilities.get(key, probabilities.get(int(key), 0.0))
        try:
            normalized_probs[key] = float(val)
        except (TypeError, ValueError) as exc:
            raise ToolValidationError(f'Probabilidad inválida para la clase {key}.') from exc

    result = puntuar_dimensiones(cleaned, valid_stars, normalized_probs)
    detected_labeled = [
        {'key': dim, 'label': DIMENSION_LABELS.get(dim, dim)}
        for dim in result['dimensiones_detectadas']
    ]
    return {
        'sentimiento_global': result['sentimiento_global'],
        'dimensiones_detectadas': result['dimensiones_detectadas'],
        'dimensiones_detalle': detected_labeled,
        'scores': {
            'atencion_cliente': round(float(result['atencion_cliente_score']), 4),
            'envio_logistica': round(float(result['envio_logistica_score']), 4),
            'calidad_producto': round(float(result['calidad_producto_score']), 4),
            'precio_valor': round(float(result['precio_valor_score']), 4),
            'ux_bugs': round(float(result['ux_bugs_score']), 4),
        },
    }


def tool_retrieve_response_playbook(stars: Any, dimensions: Any = None) -> dict[str, Any]:
    """Tool para consultar protocolos de respuesta comercial."""
    valid_stars = _validate_stars(stars)
    if dimensions is None:
        valid_dims: list[str] = []
    elif isinstance(dimensions, list) and all(isinstance(d, str) for d in dimensions):
        valid_dims = [d for d in dimensions if d in VALID_DIMENSIONS]
    else:
        raise ToolValidationError('El argumento "dimensions" debe ser una lista de nombres de dimensiones.')
    return lookup_playbook(valid_stars, valid_dims)


def tool_get_model_metrics(prediction_service=None) -> dict[str, Any]:
    """Tool para consultar métricas reales congeladas del clasificador."""
    service = prediction_service if prediction_service is not None else model_service
    try:
        data = service.metrics()
    except ModelUnavailable as exc:
        raise PredictionServiceFailure(str(exc.detail), code='model_unavailable') from exc
    except Exception as exc:
        raise PredictionServiceFailure(
            f'No fue posible obtener las métricas del modelo: {type(exc).__name__}.',
            code='metrics_error',
        ) from exc

    metrics = data.get('metrics', {})
    comparison_models = []
    if data.get('comparison') and isinstance(data['comparison'].get('models'), list):
        for item in data['comparison']['models']:
            m = item.get('metrics', {})
            comparison_models.append({
                'model': item.get('model'),
                'morphology': item.get('morphology'),
                'ngram_range': item.get('ngram_range'),
                'macro_f1': round(float(m.get('macro_f1', 0.0)), 4),
                'accuracy': round(float(m.get('accuracy', 0.0)), 4),
                'mae_stars': round(float(m.get('mae_stars', 0.0)), 4),
            })

    return {
        'model_id': data.get('model_id'),
        'mode': data.get('mode'),
        'split': data.get('split'),
        'dataset': data.get('dataset'),
        'classifier': data.get('configuration', {}).get('classifier', {}).get('name'),
        'feature_count': data.get('configuration', {}).get('feature_count'),
        'rows_evaluated': metrics.get('rows'),
        'macro_f1': round(float(metrics.get('macro_f1', 0.0)), 4),
        'accuracy': round(float(metrics.get('accuracy', 0.0)), 4),
        'mae_stars': round(float(metrics.get('mae_stars', 0.0)), 4),
        'per_class': [
            {
                'stars': item['stars'],
                'precision': round(float(item['precision']), 4),
                'recall': round(float(item['recall']), 4),
                'f1': round(float(item['f1']), 4),
                'support': item['support'],
            }
            for item in metrics.get('per_class', [])
        ],
        'comparison_validation': comparison_models,
        'probability_notice': data.get('probability_notice'),
    }


def tool_get_entity_reputation(entity_name: Any = '') -> dict[str, Any]:
    """Tool para consultar reputación y semáforo 5D de entidades en BD."""
    if entity_name is None:
        entity_name = ''
    if not isinstance(entity_name, str):
        raise ToolValidationError('El argumento "entity_name" debe ser una cadena de texto.')

    query = entity_name.strip()
    all_entities = list(Entidad.objects.all().order_by('-fecha_creacion')[:20])
    available = [
        {'id': str(e.id), 'nombre': e.nombre, 'categoria': e.get_categoria_display()}
        for e in all_entities
    ]

    if not query:
        return {
            'found': False,
            'total_registered': len(available),
            'available_entities': available,
            'message': 'Se devolvió el listado de entidades registradas en el catálogo.',
        }

    matched = Entidad.objects.filter(nombre__icontains=query).first()
    if matched is None:
        return {
            'found': False,
            'queried_name': query,
            'total_registered': len(available),
            'available_entities': available,
            'message': f"No se encontró ninguna entidad registrada que coincida con '{query}'.",
        }

    diagnosticos = list(DiagnosticoIQ.objects.filter(comentario__entidad=matched))
    semaforo_raw = calcular_semaforo_entidad(diagnosticos)
    semaforo = {
        dim: {
            'etiqueta': DIMENSION_LABELS.get(dim, dim),
            'porcentaje': vals['score'],
            'color': vals['badge'],
            'menciones': vals['menciones'],
        }
        for dim, vals in semaforo_raw.items()
    }
    avg_stars = (
        round(sum(d.estrellas_predichas for d in diagnosticos) / len(diagnosticos), 2)
        if diagnosticos
        else None
    )
    return {
        'found': True,
        'entity': {
            'id': str(matched.id),
            'nombre': matched.nombre,
            'categoria': matched.get_categoria_display(),
            'fuente': matched.get_tipo_fuente_display(),
        },
        'total_reviews': len(diagnosticos),
        'average_predicted_stars': avg_stars,
        'semaforo': semaforo,
    }


def execute_tool(
    name: str,
    arguments: dict[str, Any],
    allowed_tools: set[str],
    prediction_service=None,
) -> dict[str, Any]:
    """Valida permisos y argumentos, y ejecuta la herramienta solicitada."""
    if name not in allowed_tools:
        raise ToolValidationError(f"La herramienta '{name}' no está permitida en esta ruta.")
    if not isinstance(arguments, dict):
        raise ToolValidationError('Los argumentos de la herramienta deben ser un objeto JSON.')

    if name == 'predict_review_stars':
        return tool_predict_review_stars(arguments.get('text'), prediction_service=prediction_service)
    if name == 'analyze_review_dimensions':
        return tool_analyze_review_dimensions(
            arguments.get('text'),
            arguments.get('stars'),
            arguments.get('probabilities'),
        )
    if name == 'retrieve_response_playbook':
        return tool_retrieve_response_playbook(
            arguments.get('stars'),
            arguments.get('dimensions'),
        )
    if name == 'get_model_metrics':
        return tool_get_model_metrics(prediction_service=prediction_service)
    if name == 'get_entity_reputation':
        return tool_get_entity_reputation(arguments.get('entity_name', ''))

    raise ToolValidationError(f"Herramienta desconocida: '{name}'.")
