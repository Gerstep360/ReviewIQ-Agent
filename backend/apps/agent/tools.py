"""Herramientas (Tools) reales y validadas para ReviewIQ-Agent.

Expone el servicio predictivo original del primer parcial (`model_service`),
el motor de dimensiones (`dimensions.py`), las métricas reales, la reputación
de entidades registradas y el playbook operativo comercial.
"""

from __future__ import annotations

import re
import time
from typing import Any

from django.conf import settings

from backend.api.exceptions import ModelBusy, ModelUnavailable
from backend.api.service import model_service
from backend.apps.agent.playbook import lookup_playbook
from backend.apps.reviewiq.dimensions import calcular_semaforo_entidad, puntuar_dimensiones
from backend.apps.reviewiq.intelligence.comparison import compare_entities
from backend.apps.reviewiq.intelligence.contracts import IntelligenceDomainError
from backend.apps.reviewiq.intelligence.evolution import get_reputation_evolution
from backend.apps.reviewiq.intelligence.improvement import build_improvement_evidence
from backend.apps.reviewiq.intelligence.recurring_issues import detect_recurring_issues
from backend.apps.reviewiq.models import ComentarioCrudo, DiagnosticoIQ, Entidad
from backend.apps.reviewiq.scraper import mapear_categoria_playstore, sincronizar_app_playstore

PACKAGE_ID_RE = re.compile(r'^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$')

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
    'search_playstore_apps': {
        'type': 'function',
        'function': {
            'name': 'search_playstore_apps',
            'description': (
                'Busca aplicaciones o juegos en Google Play Store en tiempo real '
                '(ej. "juegos de estrategia", "Clash Royale", "PedidosYa", "banca") '
                'y devuelve su package_id (app_id), título, género, calificación y desarrollador.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'query': {
                        'type': 'string',
                        'description': 'Término de búsqueda de la aplicación, juego o categoría en Google Play.',
                    },
                    'limit': {
                        'type': 'integer',
                        'minimum': 1,
                        'maximum': 15,
                        'description': 'Cantidad máxima de resultados (por defecto 6).',
                    },
                },
                'required': ['query'],
                'additionalProperties': False,
            },
        },
    },
    'fetch_and_analyze_playstore_reviews': {
        'type': 'function',
        'function': {
            'name': 'fetch_and_analyze_playstore_reviews',
            'description': (
                'Extrae comentarios reales en español de una aplicación en Google Play Store '
                '(usando su package_id), los clasifica con el modelo real de ReviewIQ (1-5 estrellas + 5 dimensiones) '
                'y opcionalmente los guarda en el catálogo bajo una categoría personalizada '
                '(juegos, entretenimiento, delivery, banca_finanzas, compras, educacion, etc.).'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'package_id': {
                        'type': 'string',
                        'description': 'Identificador de paquete en Google Play (ej. com.supercell.clashroyale).',
                    },
                    'count': {
                        'type': 'integer',
                        'minimum': 1,
                        'maximum': 30,
                        'description': 'Cantidad de reseñas a analizar (entre 1 y 30, por defecto 10).',
                    },
                    'categoria': {
                        'type': 'string',
                        'description': 'Categoría donde guardar la app (ej. juegos, delivery, banca_finanzas, compras, entretenimiento, educacion, productividad, redes_sociales, auto).',
                    },
                    'save_to_catalog': {
                        'type': 'boolean',
                        'description': 'Si es true, guarda la app y sus comentarios analizados en la base de datos de ReviewIQ.',
                    },
                },
                'required': ['package_id'],
                'additionalProperties': False,
            },
        },
    },
    'get_entity_reviews_from_catalog': {
        'type': 'function',
        'function': {
            'name': 'get_entity_reviews_from_catalog',
            'description': (
                'Lee los comentarios guardados y sus diagnósticos de ReviewIQ desde la base de datos '
                'para una aplicación o negocio registrado en el catálogo.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'entity_name': {
                        'type': 'string',
                        'description': 'Nombre parcial o completo de la aplicación/empresa guardada.',
                    },
                    'limit': {
                        'type': 'integer',
                        'minimum': 1,
                        'maximum': 25,
                        'description': 'Cantidad máxima de comentarios a recuperar (por defecto 10).',
                    },
                },
                'required': ['entity_name'],
                'additionalProperties': False,
            },
        },
    },
    'compare_entity_reputation': {
        'type': 'function',
        'function': {
            'name': 'compare_entity_reputation',
            'description': (
                'Compara la reputación comercial entre 2 y 4 entidades/competidores registrados '
                'en el catálogo de ReviewIQ sobre una misma cohorte analítica y rango de fechas, '
                'calculando estrellas promedio, tasa negativa, puntajes por dimensión (0-100 o null sin menciones) '
                'y brechas entre entidades.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'entities': {
                        'type': 'array',
                        'items': {'type': 'string'},
                        'minItems': 2,
                        'maxItems': 4,
                        'description': 'Lista de 2 a 4 nombres o UUIDs de entidades del catálogo a comparar.',
                    },
                    'start_date': {
                        'type': 'string',
                        'description': 'Fecha inicial inclusiva en formato YYYY-MM-DD (opcional; por defecto últimos 90 días).',
                    },
                    'end_date': {
                        'type': 'string',
                        'description': 'Fecha final exclusiva/inclusiva en formato YYYY-MM-DD (opcional; por defecto hoy).',
                    },
                    'dimensions': {
                        'type': 'array',
                        'items': {'type': 'string', 'enum': sorted(VALID_DIMENSIONS)},
                        'description': 'Subconjunto opcional de dimensiones a comparar.',
                    },
                    'date_basis': {
                        'type': 'string',
                        'enum': ['publication', 'capture'],
                        'description': 'Base temporal: publication (por defecto) o capture.',
                    },
                },
                'required': ['entities'],
                'additionalProperties': False,
            },
        },
    },
    'build_improvement_evidence': {
        'type': 'function',
        'function': {
            'name': 'build_improvement_evidence',
            'description': (
                'Construye la evidencia cuantitativa priorizada para un plan de mejora comercial de una entidad '
                'del catálogo: combina problemas recurrentes, severidad por dimensión, priority_score '
                '(100 * frecuencia * severidad), protocolos aplicables del playbook e indicadores con línea base.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'entity': {
                        'type': 'string',
                        'description': 'Nombre o UUID de la entidad registrada en el catálogo.',
                    },
                    'start_date': {
                        'type': 'string',
                        'description': 'Fecha inicial YYYY-MM-DD (opcional).',
                    },
                    'end_date': {
                        'type': 'string',
                        'description': 'Fecha final YYYY-MM-DD (opcional).',
                    },
                    'dimensions': {
                        'type': 'array',
                        'items': {'type': 'string', 'enum': sorted(VALID_DIMENSIONS)},
                        'description': 'Dimensiones a priorizar (opcional; por defecto las 5).',
                    },
                    'goal': {
                        'type': 'string',
                        'description': 'Objetivo comercial opcional del usuario (ej. reducir reclamos de envíos).',
                    },
                    'date_basis': {
                        'type': 'string',
                        'enum': ['publication', 'capture'],
                        'description': 'Base temporal: publication o capture.',
                    },
                },
                'required': ['entity'],
                'additionalProperties': False,
            },
        },
    },
    'detect_recurring_issues': {
        'type': 'function',
        'function': {
            'name': 'detect_recurring_issues',
            'description': (
                'Detecta problemas y quejas recurrentes en reseñas negativas (1-2★) de una entidad '
                'del catálogo mediante TF-IDF (n-gramas 1-2) y clustering aglomerativo determinista, '
                'devolviendo grupos ordenados por frecuencia, términos representativos y reseñas de evidencia.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'entity': {
                        'type': 'string',
                        'description': 'Nombre o UUID de la entidad registrada en el catálogo.',
                    },
                    'start_date': {
                        'type': 'string',
                        'description': 'Fecha inicial YYYY-MM-DD (opcional).',
                    },
                    'end_date': {
                        'type': 'string',
                        'description': 'Fecha final YYYY-MM-DD (opcional).',
                    },
                    'dimensions': {
                        'type': 'array',
                        'items': {'type': 'string', 'enum': sorted(VALID_DIMENSIONS)},
                        'description': 'Dimensiones a inspeccionar (opcional).',
                    },
                    'min_occurrences': {
                        'type': 'integer',
                        'minimum': 2,
                        'maximum': 20,
                        'description': 'Mínimo de reseñas para formar un grupo recurrente (por defecto 3).',
                    },
                    'date_basis': {
                        'type': 'string',
                        'enum': ['publication', 'capture'],
                        'description': 'Base temporal: publication o capture.',
                    },
                },
                'required': ['entity'],
                'additionalProperties': False,
            },
        },
    },
    'get_reputation_evolution': {
        'type': 'function',
        'function': {
            'name': 'get_reputation_evolution',
            'description': (
                'Calcula la serie temporal real de reputación de una entidad del catálogo '
                'con granularidad semanal (week) o mensual (month), preservando periodos vacíos como null '
                'sin interpolación, con variaciones por periodo y tendencia global.'
            ),
            'parameters': {
                'type': 'object',
                'properties': {
                    'entity': {
                        'type': 'string',
                        'description': 'Nombre o UUID de la entidad registrada en el catálogo.',
                    },
                    'start_date': {
                        'type': 'string',
                        'description': 'Fecha inicial YYYY-MM-DD (opcional).',
                    },
                    'end_date': {
                        'type': 'string',
                        'description': 'Fecha final YYYY-MM-DD (opcional).',
                    },
                    'granularity': {
                        'type': 'string',
                        'enum': ['week', 'month'],
                        'description': 'Granularidad temporal: week o month (por defecto month).',
                    },
                    'dimensions': {
                        'type': 'array',
                        'items': {'type': 'string', 'enum': sorted(VALID_DIMENSIONS)},
                        'description': 'Dimensiones a incluir en la serie temporal (opcional).',
                    },
                    'date_basis': {
                        'type': 'string',
                        'enum': ['publication', 'capture'],
                        'description': 'Base temporal: publication o capture.',
                    },
                },
                'required': ['entity'],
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


def _resolve_single_catalog_entity(query: str) -> tuple[Entidad | None, list[dict[str, str]]]:
    """Resuelve una entidad sin silenciar ambigüedades: exacto primero, luego icontains único."""
    exact = list(Entidad.objects.filter(nombre__iexact=query))
    if len(exact) == 1:
        return exact[0], []
    ext = list(Entidad.objects.filter(identificador_externo__iexact=query))
    if len(ext) == 1:
        return ext[0], []
    partial = list(Entidad.objects.filter(nombre__icontains=query).order_by('nombre')[:10])
    if len(partial) == 1:
        return partial[0], []
    if len(partial) > 1:
        candidates = [
            {'id': str(e.id), 'nombre': e.nombre, 'categoria': e.get_categoria_display()}
            for e in partial
        ]
        return None, candidates
    return None, []


def tool_get_entity_reputation(entity_name: Any = '') -> dict[str, Any]:
    """Tool para consultar reputación y semáforo 5D de entidades en BD (CU-23)."""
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

    matched, candidates = _resolve_single_catalog_entity(query)
    if candidates:
        return {
            'found': False,
            'ambiguous': True,
            'queried_name': query,
            'candidates': candidates,
            'message': (
                f"El término '{query}' coincide con múltiples entidades registradas. "
                'Por favor especifica cuál deseas consultar.'
            ),
        }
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
            'porcentaje': vals['score'] if vals.get('menciones', 0) > 0 else None,
            'color': vals['badge'] if vals.get('menciones', 0) > 0 else 'sin_datos',
            'menciones': vals.get('menciones', 0),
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


def tool_search_playstore_apps(query: Any, limit: Any = 6) -> dict[str, Any]:
    """Busca aplicaciones en Google Play Store en tiempo real."""
    if not isinstance(query, str) or not query.strip():
        raise ToolValidationError('El argumento "query" es obligatorio para buscar en Google Play.')
    cleaned_query = query.strip()[:120]
    try:
        n_hits = max(1, min(int(limit or 6), 15))
    except (TypeError, ValueError):
        n_hits = 6

    try:
        from google_play_scraper import search as gps_search
        raw_results = gps_search(cleaned_query, n_hits=n_hits, lang='es', country='bo')
    except Exception as exc:
        raise RuntimeError(f'Error al buscar en Google Play Store: {exc}') from exc

    apps = []
    seen_pkgs: set[str] = set()
    for r in raw_results:
        pkg_id = (r.get('appId') or '').strip()
        title = (r.get('title') or '').strip()
        developer = (r.get('developer') or '').strip()
        # Workaround conocido de google_play_scraper: la tarjeta destacada (#1)
        # a veces llega con appId=None; recuperamos el package_id por desarrollador o catálogo.
        if not pkg_id and title:
            norm_title = title.lower()
            if developer:
                try:
                    dev_hits = gps_search(developer, n_hits=12, lang='es', country='bo')
                    for dh in dev_hits:
                        dh_pkg = (dh.get('appId') or '').strip()
                        dh_title = (dh.get('title') or '').strip().lower()
                        if dh_pkg and (dh_title == norm_title or norm_title in dh_title):
                            pkg_id = dh_pkg
                            break
                except Exception:
                    pkg_id = ''
            if not pkg_id:
                existing = Entidad.objects.filter(nombre__iexact=title).exclude(identificador_externo='').first()
                if existing and existing.identificador_externo:
                    pkg_id = existing.identificador_externo.strip()
        if not pkg_id or pkg_id in seen_pkgs:
            continue
        seen_pkgs.add(pkg_id)
        apps.append({
            'package_id': pkg_id,
            'title': title or r.get('title'),
            'genre': r.get('genre'),
            'score': r.get('score'),
            'developer': developer or r.get('developer'),
            'installs': r.get('installs'),
        })
    return {
        'query': cleaned_query,
        'count': len(apps),
        'apps': apps,
    }


def tool_fetch_and_analyze_playstore_reviews(
    package_id: Any,
    count: Any = 10,
    categoria: Any = 'auto',
    save_to_catalog: Any = False,
    prediction_service=None,
) -> dict[str, Any]:
    """Extrae reseñas de Google Play, las clasifica con ReviewIQ y opcionalmente las guarda."""
    if not isinstance(package_id, str) or not package_id.strip():
        raise ToolValidationError('El argumento "package_id" es obligatorio (ej. com.whatsapp).')
    pkg = package_id.strip()[:180]
    if not PACKAGE_ID_RE.match(pkg):
        raise ToolValidationError(
            f"El package_id '{pkg}' no tiene formato válido de Google Play (ej. com.supercell.clashroyale). "
            'No se permiten URLs ni espacios.'
        )
    try:
        n_count = max(1, min(int(count or 10), 30))
    except (TypeError, ValueError):
        n_count = 10

    cat_str = (str(categoria or 'auto')).strip().lower()
    valid_cats = {c[0] for c in Entidad.CATEGORIAS}
    if cat_str != 'auto' and cat_str not in valid_cats:
        cat_str = 'auto'

    save_flag = bool(save_to_catalog)

    if save_flag:
        try:
            synced = sincronizar_app_playstore(
                package_id=pkg,
                categoria=cat_str,
                cantidad=n_count,
                pais='bo',
            )
        except Exception as exc:
            raise PredictionServiceFailure(
                f'No se pudo sincronizar y clasificar la app {pkg}: {exc}',
                code='playstore_sync_error',
            ) from exc

        entidad = synced['entidad']
        comentarios = list(
            entidad.comentarios.select_related('diagnostico').order_by('-fecha_captura')[:10]
        )
        samples = [
            {
                'texto': c.texto[:220],
                'estrellas_origen': c.estrellas_origen,
                'estrellas_reviewiq': c.diagnostico.estrellas_predichas if hasattr(c, 'diagnostico') else None,
                'sentimiento': c.diagnostico.sentimiento_global if hasattr(c, 'diagnostico') else None,
            }
            for c in comentarios
        ]
        clean_semaforo = {
            dim: {
                'etiqueta': DIMENSION_LABELS.get(dim, dim),
                'score': vals.get('score') if vals.get('menciones', 0) > 0 else None,
                'badge': vals.get('badge') if vals.get('menciones', 0) > 0 else 'sin_datos',
                'menciones': vals.get('menciones', 0),
            }
            for dim, vals in (synced.get('semaforo') or {}).items()
        }
        return {
            'saved_to_catalog': True,
            'entity': {
                'id': str(entidad.id),
                'nombre': entidad.nombre,
                'package_id': entidad.identificador_externo,
                'categoria': entidad.categoria,
                'categoria_label': entidad.get_categoria_display(),
            },
            'total_processed': synced['total_procesadas'],
            'requested_count': n_count,
            'fetched_count': synced.get('fetched_count', synced['total_procesadas']),
            'analyzed_count': synced['total_procesadas'],
            'saved_count': synced.get('saved_count', synced['total_procesadas']),
            'already_exists_count': synced.get('already_exists_count', 0),
            'model_id': synced.get('model_id'),
            'average_predicted_stars': synced['calificacion_promedio'],
            'semaforo': clean_semaforo,
            'sample_reviews': samples,
        }

    # Modo análisis en tiempo real sin guardar en BD
    from google_play_scraper import Sort, app as get_app_info, reviews as gps_reviews
    try:
        info = get_app_info(pkg, lang='es', country='bo')
        app_title = info.get('title', pkg).split(' - ')[0]
        inferred_cat = mapear_categoria_playstore(info.get('genreId'), info.get('genre'), fallback='delivery')
        raw_reviews, _ = gps_reviews(pkg, lang='es', country='bo', sort=Sort.NEWEST, count=n_count)
    except Exception as exc:
        raise RuntimeError(f'Error al consultar Google Play Store para {pkg}: {exc}') from exc

    texts = [(r.get('content') or '').strip() for r in raw_reviews if (r.get('content') or '').strip()]
    if not texts:
        return {
            'saved_to_catalog': False,
            'package_id': pkg,
            'app_title': app_title,
            'inferred_category': inferred_cat,
            'total_analyzed': 0,
            'sample_reviews': [],
        }

    service = prediction_service if prediction_service is not None else model_service
    try:
        with service.inference() as predictor:
            preds = predictor.predict(texts)
    except ModelUnavailable as exc:
        raise PredictionServiceFailure(str(exc.detail), code='model_unavailable') from exc

    samples = []
    stars_sum = 0
    for txt, raw_r, pred in zip(texts, raw_reviews, preds):
        stars = int(pred['stars'])
        stars_sum += stars
        dims = puntuar_dimensiones(txt, stars, pred['probabilities'])
        probs = pred['probabilities']
        confianza = round(float(max(probs.values())), 4) if probs else 0.0
        samples.append({
            'texto': txt[:220],
            'estrellas_playstore': int(raw_r.get('score', 3)),
            'estrellas_reviewiq': stars,
            'confianza': confianza,
            'sentimiento': dims['sentimiento_global'],
            'dimensiones': dims['dimensiones_detectadas'],
        })

    return {
        'saved_to_catalog': False,
        'package_id': pkg,
        'app_title': app_title,
        'inferred_category': inferred_cat,
        'requested_count': n_count,
        'fetched_count': len(raw_reviews),
        'analyzed_count': len(samples),
        'saved_count': 0,
        'already_exists_count': 0,
        'model_id': str(preds[0].get('model_id')) if preds else None,
        'total_analyzed': len(samples),
        'average_predicted_stars': round(stars_sum / len(samples), 2),
        'sample_reviews': samples[:10],
    }


def tool_get_entity_reviews_from_catalog(entity_name: Any, limit: Any = 10) -> dict[str, Any]:
    """Recupera comentarios guardados y diagnósticos de una app/entidad del catálogo."""
    if not isinstance(entity_name, str) or not entity_name.strip():
        raise ToolValidationError('El argumento "entity_name" es obligatorio.')
    query = entity_name.strip()
    try:
        n_limit = max(1, min(int(limit or 10), 25))
    except (TypeError, ValueError):
        n_limit = 10

    matched, candidates = _resolve_single_catalog_entity(query)
    if candidates:
        return {
            'found': False,
            'ambiguous': True,
            'queried_name': query,
            'candidates': candidates,
            'message': (
                f"El término '{query}' coincide con varias entidades del catálogo. "
                'Por favor especifica cuál deseas inspeccionar.'
            ),
            'reviews': [],
        }
    if matched is None:
        return {
            'found': False,
            'message': f"No se encontró ninguna entidad que coincida con '{query}' en el catálogo.",
            'reviews': [],
        }

    qs = matched.comentarios.select_related('diagnostico').order_by('-fecha_captura')[:n_limit]
    items = []
    for c in qs:
        diag = getattr(c, 'diagnostico', None)
        items.append({
            'texto': c.texto[:260],
            'estrellas_origen': c.estrellas_origen,
            'estrellas_reviewiq': diag.estrellas_predichas if diag else None,
            'sentimiento': diag.sentimiento_global if diag else None,
        })
    return {
        'found': True,
        'entity': {
            'id': str(matched.id),
            'nombre': matched.nombre,
            'categoria': matched.get_categoria_display(),
        },
        'count': len(items),
        'reviews': items,
    }


_CLARIFICATION_ERROR_CODES = {
    'ambiguous_entity',
    'entity_not_found',
    'insufficient_entities',
    'duplicate_entity',
}


def _execute_intelligence_service(fn, *args, **kwargs) -> dict[str, Any]:
    """Ejecuta un servicio de inteligencia de dominio traduciendo errores a contratos del agente."""
    try:
        return fn(*args, **kwargs)
    except IntelligenceDomainError as exc:
        if exc.code in _CLARIFICATION_ERROR_CODES:
            return {
                'clarification_required': True,
                'error_code': exc.code,
                'message': str(exc),
                'details': exc.details,
            }
        raise ToolValidationError(str(exc)) from exc


def tool_compare_entity_reputation(
    entities: Any,
    start_date: Any = None,
    end_date: Any = None,
    dimensions: Any = None,
    date_basis: Any = 'publication',
) -> dict[str, Any]:
    """Tool CU-26: compara reputación de 2 a 4 entidades sobre la misma cohorte analítica."""
    if not isinstance(entities, list) or not all(isinstance(e, str) for e in entities):
        raise ToolValidationError('El argumento "entities" debe ser una lista de nombres o UUIDs de entidades.')
    return _execute_intelligence_service(
        compare_entities,
        entities,
        start_date=start_date,
        end_date=end_date,
        dimensions=dimensions,
        date_basis=date_basis or 'publication',
    )


def tool_build_improvement_evidence(
    entity: Any,
    start_date: Any = None,
    end_date: Any = None,
    dimensions: Any = None,
    goal: Any = None,
    date_basis: Any = 'publication',
) -> dict[str, Any]:
    """Tool CU-27: construye evidencia priorizada para un plan de mejora comercial."""
    if not isinstance(entity, str) or not entity.strip():
        raise ToolValidationError('El argumento "entity" es obligatorio.')
    return _execute_intelligence_service(
        build_improvement_evidence,
        entity,
        start_date=start_date,
        end_date=end_date,
        dimensions=dimensions,
        goal=goal,
        date_basis=date_basis or 'publication',
    )


def tool_detect_recurring_issues(
    entity: Any,
    start_date: Any = None,
    end_date: Any = None,
    dimensions: Any = None,
    min_occurrences: Any = 3,
    date_basis: Any = 'publication',
) -> dict[str, Any]:
    """Tool CU-28: detecta problemas recurrentes con TF-IDF + clustering determinista."""
    if not isinstance(entity, str) or not entity.strip():
        raise ToolValidationError('El argumento "entity" es obligatorio.')
    try:
        min_occ = max(2, min(int(min_occurrences or 3), 20))
    except (TypeError, ValueError) as exc:
        raise ToolValidationError('El argumento "min_occurrences" debe ser un entero entre 2 y 20.') from exc
    return _execute_intelligence_service(
        detect_recurring_issues,
        entity,
        start_date=start_date,
        end_date=end_date,
        dimensions=dimensions,
        min_occurrences=min_occ,
        date_basis=date_basis or 'publication',
    )


def tool_get_reputation_evolution(
    entity: Any,
    start_date: Any = None,
    end_date: Any = None,
    granularity: Any = 'month',
    dimensions: Any = None,
    date_basis: Any = 'publication',
) -> dict[str, Any]:
    """Tool CU-29: calcula la evolución temporal semanal o mensual de reputación."""
    if not isinstance(entity, str) or not entity.strip():
        raise ToolValidationError('El argumento "entity" es obligatorio.')
    return _execute_intelligence_service(
        get_reputation_evolution,
        entity,
        start_date=start_date,
        end_date=end_date,
        granularity=granularity or 'month',
        dimensions=dimensions,
        date_basis=date_basis or 'publication',
    )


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
    if name == 'search_playstore_apps':
        return tool_search_playstore_apps(arguments.get('query'), arguments.get('limit', 6))
    if name == 'fetch_and_analyze_playstore_reviews':
        return tool_fetch_and_analyze_playstore_reviews(
            arguments.get('package_id'),
            arguments.get('count', 10),
            arguments.get('categoria', 'auto'),
            arguments.get('save_to_catalog', False),
            prediction_service=prediction_service,
        )
    if name == 'get_entity_reviews_from_catalog':
        return tool_get_entity_reviews_from_catalog(
            arguments.get('entity_name'),
            arguments.get('limit', 10),
        )
    if name == 'compare_entity_reputation':
        return tool_compare_entity_reputation(
            arguments.get('entities'),
            start_date=arguments.get('start_date'),
            end_date=arguments.get('end_date'),
            dimensions=arguments.get('dimensions'),
            date_basis=arguments.get('date_basis', 'publication'),
        )
    if name == 'build_improvement_evidence':
        return tool_build_improvement_evidence(
            arguments.get('entity'),
            start_date=arguments.get('start_date'),
            end_date=arguments.get('end_date'),
            dimensions=arguments.get('dimensions'),
            goal=arguments.get('goal'),
            date_basis=arguments.get('date_basis', 'publication'),
        )
    if name == 'detect_recurring_issues':
        return tool_detect_recurring_issues(
            arguments.get('entity'),
            start_date=arguments.get('start_date'),
            end_date=arguments.get('end_date'),
            dimensions=arguments.get('dimensions'),
            min_occurrences=arguments.get('min_occurrences', 3),
            date_basis=arguments.get('date_basis', 'publication'),
        )
    if name == 'get_reputation_evolution':
        return tool_get_reputation_evolution(
            arguments.get('entity'),
            start_date=arguments.get('start_date'),
            end_date=arguments.get('end_date'),
            granularity=arguments.get('granularity', 'month'),
            dimensions=arguments.get('dimensions'),
            date_basis=arguments.get('date_basis', 'publication'),
        )

    raise ToolValidationError(f"Herramienta desconocida: '{name}'.")
