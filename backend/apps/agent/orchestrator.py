"""Orquestador principal de ReviewIQ-Agent.

Implementa tres patrones agénticos coordinados dentro del dominio de ReviewIQ:
1. Patrón 7 · Router y especialistas:
   Una primera llamada al LLM clasifica la intención y suficiencia de la solicitud
   en una de cuatro rutas (`review_diagnosis`, `reputation_consult`, `need_more_info`,
   `out_of_scope`), derivando cada caso a su especialista o respondiendo directamente.
2. Patrón 1 · Tool use (con límites y validación estricta):
   El especialista seleccionado invoca herramientas reales permitidas —incluido el
   clasificador del primer parcial `predict_review_stars`— respetando un máximo de
   llamadas (`AGENT_MAX_TOOL_CALLS`) y registrando argumentos, resultados y errores.
3. Patrón 4 · Prompt chaining:
   La salida estructurada del enrutador y los resultados reales de las herramientas
   alimentan una llamada de síntesis final al LLM que redacta el diagnóstico,
   borrador de respuesta comercial y acciones recomendadas citando fuentes reales.
"""

from __future__ import annotations

import json
import time
from typing import Any

from django.conf import settings

from backend.apps.agent.llm_client import LLMUnavailableError, NvidiaLLMClient
from backend.apps.agent.logger import AgentTrace
from backend.apps.agent.tools import (
    PredictionServiceFailure,
    ToolValidationError,
    execute_tool,
    get_tool_schemas,
)

VALID_ROUTES = {
    'review_diagnosis',
    'reputation_consult',
    'playstore_ops',
    'need_more_info',
    'out_of_scope',
}

ROUTE_ALLOWED_TOOLS: dict[str, list[str]] = {
    'review_diagnosis': [
        'predict_review_stars',
        'analyze_review_dimensions',
        'retrieve_response_playbook',
    ],
    'reputation_consult': [
        'get_model_metrics',
        'get_entity_reputation',
        'get_entity_reviews_from_catalog',
        'retrieve_response_playbook',
    ],
    'playstore_ops': [
        'search_playstore_apps',
        'fetch_and_analyze_playstore_reviews',
        'get_entity_reputation',
        'get_entity_reviews_from_catalog',
    ],
}

ROUTER_SYSTEM_PROMPT = """Eres el módulo Enrutador (Patrón 7 · Router y especialistas) de ReviewIQ-Agent, un asistente especializado EXCLUSIVAMENTE en:
1. Analizar y diagnosticar reseñas comerciales de clientes en español (predecir 1 a 5 estrellas, detectar dimensiones afectadas y proponer respuesta comercial / plan de acción).
2. Buscar aplicaciones en Google Play Store en tiempo real (juegos, delivery, finanzas, entretenimiento, etc.), extraer/clasificar sus comentarios con ReviewIQ y guardarlos en el catálogo por categoría.
3. Consultar las métricas reales del modelo clasificador de ReviewIQ (macro-F1, accuracy, MAE, comparación LogisticRegression vs MultinomialNB), la reputación/semáforo o los comentarios guardados de entidades en el catálogo.

Debes analizar la solicitud actual del usuario (considerando el historial si existe) y responder ÚNICAMENTE con un objeto JSON válido con estas claves exactas:
{
  "route": "review_diagnosis" | "reputation_consult" | "playstore_ops" | "need_more_info" | "out_of_scope",
  "reason": "breve justificación técnica de por qué se eligió esta ruta",
  "review_text": "texto exacto de la reseña comercial a analizar si route es review_diagnosis, de lo contrario null",
  "entity_name": "nombre de aplicación/negocio mencionado si aplica, de lo contrario null",
  "clarification_question": "pregunta clara y concreta pidiendo el dato faltante si route es need_more_info, de lo contrario null",
  "direct_response": "respuesta breve y cordial acotando el dominio de ReviewIQ si route es out_of_scope, de lo contrario null"
}

Reglas estrictas de enrutamiento:
- Elige "review_diagnosis" SOLO si existe una reseña u opinión comercial concreta de un cliente para evaluar (ya sea en el mensaje actual o combinando con el historial).
- Elige "playstore_ops" si el usuario pide buscar apps o juegos en Google Play Store, ver/analizar comentarios en tiempo real de una app de Google Play, o guardar/sincronizar una app en una categoría (ej. juegos, delivery, entretenimiento, etc.).
- Elige "reputation_consult" si el usuario pregunta por métricas del modelo de ReviewIQ, comparación LogisticRegression vs Naive Bayes, entidades del catálogo, comentarios ya guardados de una entidad o protocolos del playbook comercial.
- Elige "need_more_info" si el usuario pide analizar una reseña, redactar respuesta a un cliente o evaluar una app, PERO NO incluyó el texto de la reseña ni el nombre de la app. Nunca inventes datos.
- Elige "out_of_scope" si el tema es ajeno al dominio de ReviewIQ (recetas, matemáticas, clima, chistes, programación general, política, etc.).
- Responde SOLO con el JSON, sin texto adicional fuera del objeto JSON."""


SPECIALIST_PROMPTS: dict[str, str] = {
    'review_diagnosis': (
        'Eres el Especialista en Diagnóstico de Reseñas de ReviewIQ (Patrón 1 · Tool use). '
        'Para analizar la reseña proporcionada debes usar las herramientas disponibles en orden lógico:\n'
        '1. Llama primero a `predict_review_stars` con el texto exacto de la reseña.\n'
        '2. Con las estrellas y probabilidades REALES devueltas, llama a `analyze_review_dimensions`.\n'
        '3. Con las estrellas y las dimensiones detectadas, llama a `retrieve_response_playbook`.\n'
        'No inventes valores ni estrellas; cuando ya tengas los resultados de las herramientas, responde brevemente "TOOLS_COMPLETED".'
    ),
    'reputation_consult': (
        'Eres el Especialista en Métricas y Reputación de ReviewIQ (Patrón 1 · Tool use). '
        'Usa las herramientas disponibles para obtener datos reales antes de responder:\n'
        '- Usa `get_model_metrics` si preguntan por rendimiento, macro-F1, accuracy, MAE, clases o comparación de modelos.\n'
        '- Usa `get_entity_reputation` si preguntan por aplicaciones/negocios registrados o el catálogo.\n'
        '- Usa `get_entity_reviews_from_catalog` si preguntan por los comentarios guardados de una entidad.\n'
        '- Usa `retrieve_response_playbook` si preguntan por protocolos de atención para un nivel de estrellas.\n'
        'Cuando tengas los resultados necesarios, responde brevemente "TOOLS_COMPLETED".'
    ),
    'playstore_ops': (
        'Eres el Especialista en Google Play Store de ReviewIQ (Patrón 1 · Tool use). '
        'Usa las herramientas disponibles para buscar aplicaciones, analizar comentarios reales o guardarlos en el catálogo:\n'
        '1. Si no tienes el `package_id` exacto, llama primero a `search_playstore_apps(query)`.\n'
        '2. Si el usuario quiere ver comentarios, analizarlos o guardarlos por categoría (ej. juegos, delivery, etc.), '
        'llama a `fetch_and_analyze_playstore_reviews(package_id, count, categoria, save_to_catalog)`.\n'
        '3. Si ya estaba guardada y solo piden revisar comentarios del catálogo, usa `get_entity_reviews_from_catalog`.\n'
        'Cuando tengas los resultados, responde brevemente "TOOLS_COMPLETED".'
    ),
}


SYNTHESIS_PROMPTS: dict[str, str] = {
    'review_diagnosis': (
        'Eres ReviewIQ-Agent, un asistente conversacional experto en análisis comercial (Patrón 4 · Prompt chaining). '
        'Responde de forma natural, clara y directa en español a lo que el usuario preguntó, tomando en cuenta el historial de conversación '
        'y basándote EXCLUSIVAMENTE en los resultados reales devueltos por las herramientas (sin inventar cifras ni probabilidades).\n'
        'Si el usuario pidió un análisis completo o cómo responder, incluye de forma natural: las estrellas predichas (1–5), '
        'la probabilidad y el `model_id` (aclarando que son estimaciones del modelo), las dimensiones afectadas, '
        'las secciones del playbook aplicables (`SEC-...`) y un borrador de respuesta. '
        'Si hizo una pregunta puntual o de seguimiento, responde específicamente a eso sin rellenar secciones innecesarias.'
    ),
    'reputation_consult': (
        'Eres ReviewIQ-Agent, un asistente conversacional experto en métricas y reputación comercial (Patrón 4 · Prompt chaining). '
        'Responde de forma natural, directa y conversacional en español tomando en cuenta el historial de la charla y usando '
        'EXCLUSIVAMENTE los datos reales de las herramientas (métricas congeladas del modelo, comparación LogisticRegression vs MultinomialNB, '
        'entidades del catálogo, comentarios guardados o secciones del playbook). Cita las cifras exactas sin inventar valores.'
    ),
    'playstore_ops': (
        'Eres ReviewIQ-Agent, un asistente conversacional experto en Google Play Store y análisis de reseñas (Patrón 4 · Prompt chaining). '
        'Responde directamente a la pregunta del usuario en español usando EXCLUSIVAMENTE los datos reales devueltos por las herramientas '
        '(nunca afirmes que una app fue guardada o analizada si `fetch_and_analyze_playstore_reviews` no se ejecutó con ese resultado). '
        'Si el usuario pidió un comentario específico (ej. el más ambiguo, negativo o positivo), muéstralo textualmente con su confianza y estrellas reales; '
        'si pidió un listado o comparativa, preséntalo en una tabla clara y concisa.'
    ),
}


class ReviewIQAgent:
    """Agente IA integrado con el clasificador real del primer parcial de ReviewIQ."""

    def __init__(
        self,
        llm_client: NvidiaLLMClient | None = None,
        prediction_service=None,
        max_tool_calls: int | None = None,
        persist_logs: bool = True,
    ):
        self.llm = llm_client if llm_client is not None else NvidiaLLMClient()
        self.prediction_service = prediction_service
        self.max_tool_calls = int(
            max_tool_calls
            if max_tool_calls is not None
            else getattr(settings, 'AGENT_MAX_TOOL_CALLS', 4)
        )
        self.persist_logs = persist_logs

    def _validate_inputs(
        self,
        message: Any,
        history: Any = None,
    ) -> tuple[str, list[dict[str, str]]]:
        if not isinstance(message, str) or not message.strip():
            raise ValueError('El campo "message" es obligatorio y debe ser un texto no vacío.')
        cleaned = message.strip()
        max_len = getattr(settings, 'REVIEWIQ_MAX_TEXT_LENGTH', 3000)
        if len(cleaned) > max_len:
            raise ValueError(f'El mensaje supera el límite máximo de {max_len} caracteres.')
        if '\0' in cleaned:
            raise ValueError('El mensaje contiene caracteres nulos no permitidos.')

        clean_history: list[dict[str, str]] = []
        if history is not None:
            if not isinstance(history, list):
                raise ValueError('El campo "history" debe ser una lista de turnos.')
            for item in history[-8:]:
                if (
                    isinstance(item, dict)
                    and item.get('role') in ('user', 'assistant')
                    and isinstance(item.get('content'), str)
                    and item['content'].strip()
                ):
                    clean_history.append({
                        'role': item['role'],
                        'content': item['content'].strip()[:1500],
                    })
        return cleaned, clean_history

    def _route_request(
        self,
        message: str,
        history: list[dict[str, str]],
        trace: AgentTrace,
    ) -> dict[str, Any]:
        """Paso 1 · Patrón 7 (Router y especialistas)."""
        trace.add_pattern('Patrón 7 · Router y especialistas')
        router_messages: list[dict[str, Any]] = [{'role': 'system', 'content': ROUTER_SYSTEM_PROMPT}]
        for turn in history:
            router_messages.append(turn)
        router_messages.append({'role': 'user', 'content': message})

        decision, meta = self.llm.complete_json(router_messages, temperature=0.0, max_tokens=400)
        route = str(decision.get('route', '')).strip()
        if route not in VALID_ROUTES:
            route = 'need_more_info'
            decision['route'] = route
            decision['clarification_question'] = (
                'No pude determinar con certeza qué operación necesitas. '
                'Indícame el texto de la reseña que deseas analizar o qué métrica de ReviewIQ quieres consultar.'
            )

        trace.route = route
        trace.decision_reason = str(decision.get('reason') or '')
        trace.record_llm_call(
            step='router',
            model=meta['model'],
            duration_ms=meta['duration_ms'],
            summary=f"route={route}",
        )
        return decision

    def _run_tool_loop(
        self,
        route: str,
        message: str,
        history: list[dict[str, str]],
        decision: dict[str, Any],
        trace: AgentTrace,
    ) -> dict[str, Any]:
        """Paso 2 · Patrón 1 (Tool use acotado con validación estricta)."""
        trace.add_pattern('Patrón 1 · Tool use')
        allowed_list = ROUTE_ALLOWED_TOOLS[route]
        allowed_set = set(allowed_list)
        tool_schemas = get_tool_schemas(allowed_list)

        collected: dict[str, Any] = {
            'prediction': None,
            'dimensions': None,
            'playbook': None,
            'metrics': None,
            'entity_reputation': None,
            'playstore_search': None,
            'playstore_reviews': None,
            'catalog_reviews': None,
        }

        context_note = json.dumps(
            {
                'user_message': message,
                'extracted_review_text': decision.get('review_text'),
                'extracted_entity_name': decision.get('entity_name'),
            },
            ensure_ascii=False,
        )
        loop_messages: list[dict[str, Any]] = [
            {'role': 'system', 'content': SPECIALIST_PROMPTS[route]},
            *history,
            {'role': 'user', 'content': context_note},
        ]

        max_iterations = max(1, self.max_tool_calls)
        for iteration in range(1, max_iterations + 1):
            if len(trace.tool_calls) >= self.max_tool_calls:
                break

            llm_out, meta = self.llm.complete_with_tools(
                loop_messages,
                tools=tool_schemas,
                temperature=0.0,
                max_tokens=600,
            )
            requested_calls = llm_out['tool_calls']
            trace.record_llm_call(
                step=f'specialist_tool_decision_{iteration}',
                model=meta['model'],
                duration_ms=meta['duration_ms'],
                summary=f"requested_tools={[c['name'] for c in requested_calls]}",
            )

            if not requested_calls:
                break

            assistant_msg: dict[str, Any] = {
                'role': 'assistant',
                'content': llm_out['content'] or '',
                'tool_calls': [
                    {
                        'id': call['id'],
                        'type': 'function',
                        'function': {
                            'name': call['name'],
                            'arguments': json.dumps(call['arguments'], ensure_ascii=False),
                        },
                    }
                    for call in requested_calls
                ],
            }
            loop_messages.append(assistant_msg)

            for call in requested_calls:
                if len(trace.tool_calls) >= self.max_tool_calls:
                    trace.record_error(
                        stage='tool_limit',
                        code='max_tool_calls_reached',
                        message=f'Se alcanzó el límite máximo de {self.max_tool_calls} llamadas a herramientas.',
                    )
                    break

                tool_name = call['name']
                tool_args = call['arguments']
                # Si la herramienta analiza dimensiones y el LLM omitió probabilidades completas,
                # completamos con el resultado real ya obtenido de predict_review_stars.
                if (
                    tool_name == 'analyze_review_dimensions'
                    and collected['prediction'] is not None
                    and isinstance(tool_args, dict)
                ):
                    tool_args.setdefault('stars', collected['prediction']['stars'])
                    tool_args.setdefault('probabilities', collected['prediction']['probabilities'])
                    tool_args.setdefault('text', decision.get('review_text') or message)

                started = time.perf_counter()
                try:
                    tool_result = execute_tool(
                        tool_name,
                        tool_args,
                        allowed_tools=allowed_set,
                        prediction_service=self.prediction_service,
                    )
                    elapsed_ms = (time.perf_counter() - started) * 1000
                    trace.record_tool_call(
                        name=tool_name,
                        arguments=tool_args,
                        status='ok',
                        duration_ms=elapsed_ms,
                        result=tool_result,
                    )
                    self._store_tool_output(collected, tool_name, tool_result)
                    loop_messages.append({
                        'role': 'tool',
                        'tool_call_id': call['id'],
                        'content': json.dumps(tool_result, ensure_ascii=False),
                    })
                except PredictionServiceFailure as exc:
                    elapsed_ms = (time.perf_counter() - started) * 1000
                    trace.record_tool_call(
                        name=tool_name,
                        arguments=tool_args,
                        status='error',
                        duration_ms=elapsed_ms,
                        error=f'{exc.code}: {exc}',
                    )
                    trace.record_error(stage='prediction_tool', code=exc.code, message=str(exc))
                    raise
                except ToolValidationError as exc:
                    elapsed_ms = (time.perf_counter() - started) * 1000
                    trace.record_tool_call(
                        name=tool_name,
                        arguments=tool_args,
                        status='validation_error',
                        duration_ms=elapsed_ms,
                        error=str(exc),
                    )
                    trace.record_error(stage='tool_validation', code='invalid_tool_args', message=str(exc))
                    loop_messages.append({
                        'role': 'tool',
                        'tool_call_id': call['id'],
                        'content': json.dumps({'error': str(exc)}, ensure_ascii=False),
                    })
                except Exception as exc:
                    elapsed_ms = (time.perf_counter() - started) * 1000
                    trace.record_tool_call(
                        name=tool_name,
                        arguments=tool_args,
                        status='error',
                        duration_ms=elapsed_ms,
                        error=f'{type(exc).__name__}: {exc}',
                    )
                    trace.record_error(stage='tool_execution', code=type(exc).__name__, message=str(exc))
                    loop_messages.append({
                        'role': 'tool',
                        'tool_call_id': call['id'],
                        'content': json.dumps({'error': str(exc)}, ensure_ascii=False),
                    })

            # Si en review_diagnosis ya contamos con predicción, dimensiones y playbook, salir temprano.
            if (
                route == 'review_diagnosis'
                and collected['prediction'] is not None
                and collected['dimensions'] is not None
                and collected['playbook'] is not None
            ):
                break
            if (
                route == 'reputation_consult'
                and (
                    collected['metrics'] is not None
                    or collected['entity_reputation'] is not None
                    or collected['catalog_reviews'] is not None
                )
            ):
                break
            if (
                route == 'playstore_ops'
                and (collected['playstore_reviews'] is not None or collected['catalog_reviews'] is not None)
            ):
                break

        # Garantía de integridad del caso de uso: si estamos en review_diagnosis y el modelo real
        # aún no fue invocado (por ejemplo, si el LLM no emitió tool_calls) y hay cupo disponible,
        # ejecutamos el predictor real y sus herramientas dependientes con validación estricta.
        if route == 'review_diagnosis' and collected['prediction'] is None and len(trace.tool_calls) < self.max_tool_calls:
            review_text = (decision.get('review_text') or message).strip()
            self._invoke_checked_tool(
                'predict_review_stars',
                {'text': review_text},
                allowed_set,
                collected,
                trace,
            )

        if (
            route == 'review_diagnosis'
            and collected['prediction'] is not None
            and collected['dimensions'] is None
            and len(trace.tool_calls) < self.max_tool_calls
        ):
            review_text = (decision.get('review_text') or message).strip()
            self._invoke_checked_tool(
                'analyze_review_dimensions',
                {
                    'text': review_text,
                    'stars': collected['prediction']['stars'],
                    'probabilities': collected['prediction']['probabilities'],
                },
                allowed_set,
                collected,
                trace,
            )

        if (
            route == 'review_diagnosis'
            and collected['prediction'] is not None
            and collected['playbook'] is None
            and len(trace.tool_calls) < self.max_tool_calls
        ):
            dims = (collected['dimensions'] or {}).get('dimensiones_detectadas', [])
            self._invoke_checked_tool(
                'retrieve_response_playbook',
                {'stars': collected['prediction']['stars'], 'dimensions': dims},
                allowed_set,
                collected,
                trace,
            )

        return collected

    def _invoke_checked_tool(
        self,
        tool_name: str,
        tool_args: dict[str, Any],
        allowed_set: set[str],
        collected: dict[str, Any],
        trace: AgentTrace,
    ) -> None:
        started = time.perf_counter()
        try:
            result = execute_tool(
                tool_name,
                tool_args,
                allowed_tools=allowed_set,
                prediction_service=self.prediction_service,
            )
            elapsed_ms = (time.perf_counter() - started) * 1000
            trace.record_tool_call(
                name=tool_name,
                arguments=tool_args,
                status='ok',
                duration_ms=elapsed_ms,
                result=result,
            )
            self._store_tool_output(collected, tool_name, result)
        except PredictionServiceFailure as exc:
            elapsed_ms = (time.perf_counter() - started) * 1000
            trace.record_tool_call(
                name=tool_name,
                arguments=tool_args,
                status='error',
                duration_ms=elapsed_ms,
                error=f'{exc.code}: {exc}',
            )
            trace.record_error(stage='prediction_tool', code=exc.code, message=str(exc))
            raise

    @staticmethod
    def _store_tool_output(collected: dict[str, Any], tool_name: str, result: dict[str, Any]) -> None:
        if tool_name == 'predict_review_stars':
            collected['prediction'] = result
        elif tool_name == 'analyze_review_dimensions':
            collected['dimensions'] = result
        elif tool_name == 'retrieve_response_playbook':
            collected['playbook'] = result
        elif tool_name == 'get_model_metrics':
            collected['metrics'] = result
        elif tool_name == 'get_entity_reputation':
            collected['entity_reputation'] = result
        elif tool_name == 'search_playstore_apps':
            collected['playstore_search'] = result
        elif tool_name == 'fetch_and_analyze_playstore_reviews':
            collected['playstore_reviews'] = result
        elif tool_name == 'get_entity_reviews_from_catalog':
            collected['catalog_reviews'] = result

    def _synthesize_response(
        self,
        route: str,
        message: str,
        history: list[dict[str, str]],
        decision: dict[str, Any],
        collected: dict[str, Any],
        trace: AgentTrace,
    ) -> str:
        """Paso 3 · Patrón 4 (Prompt chaining: síntesis final fundamentada)."""
        trace.add_pattern('Patrón 4 · Prompt chaining')
        chain_payload = {
            'solicitud_original': message,
            'decision_router': {
                'route': route,
                'reason': decision.get('reason'),
                'review_text': decision.get('review_text'),
                'entity_name': decision.get('entity_name'),
            },
            'evidencia_herramientas': {
                key: value for key, value in collected.items() if value is not None
            },
        }
        synthesis_messages: list[dict[str, Any]] = [
            {'role': 'system', 'content': SYNTHESIS_PROMPTS[route]},
            *history,
            {
                'role': 'user',
                'content': (
                    'Responde a la solicitud del usuario usando el contexto previo si aplica y únicamente esta evidencia estructurada:\n'
                    + json.dumps(chain_payload, ensure_ascii=False, indent=2)
                ),
            },
        ]
        answer, meta = self.llm.complete_text(synthesis_messages, temperature=0.2, max_tokens=900)
        trace.record_llm_call(
            step='synthesis_chain',
            model=meta['model'],
            duration_ms=meta['duration_ms'],
            summary=f'chars={len(answer)}',
        )
        return answer

    def run(
        self,
        message: str,
        history: list[dict[str, str]] | None = None,
    ) -> dict[str, Any]:
        """Ejecuta el ciclo completo de ReviewIQ-Agent con logging estructurado."""
        cleaned_message, clean_history = self._validate_inputs(message, history)
        trace = AgentTrace(input_message=cleaned_message, max_tool_calls=self.max_tool_calls)

        try:
            # 1. Patrón 7 · Router y especialistas
            decision = self._route_request(cleaned_message, clean_history, trace)
            route = decision['route']

            if route == 'need_more_info':
                question = (
                    str(decision.get('clarification_question') or '').strip()
                    or 'Para ayudarte con el diagnóstico, por favor incluye el texto completo de la reseña comercial o el nombre de la aplicación que deseas consultar.'
                )
                log_record = trace.finalize(status='need_more_info', persist=self.persist_logs)
                return self._build_response(
                    status='need_more_info',
                    answer=question,
                    log_record=log_record,
                )

            if route == 'out_of_scope':
                reply = (
                    str(decision.get('direct_response') or '').strip()
                    or 'Esta solicitud está fuera del alcance de ReviewIQ-Agent. Solo puedo analizar reseñas comerciales en español (1–5 estrellas), diagnosticar sus 5 dimensiones, consultar métricas reales del modelo o revisar la reputación del catálogo de ReviewIQ.'
                )
                log_record = trace.finalize(status='out_of_scope', persist=self.persist_logs)
                return self._build_response(
                    status='out_of_scope',
                    answer=reply,
                    log_record=log_record,
                )

            # 2. Patrón 1 · Tool use acotado (especialista seleccionado)
            collected = self._run_tool_loop(route, cleaned_message, clean_history, decision, trace)

            # 3. Patrón 4 · Prompt chaining (síntesis final fundamentada)
            answer = self._synthesize_response(route, cleaned_message, clean_history, decision, collected, trace)
            log_record = trace.finalize(status='ok', persist=self.persist_logs)
            return self._build_response(
                status='ok',
                answer=answer,
                log_record=log_record,
                collected=collected,
            )

        except PredictionServiceFailure as exc:
            log_record = trace.finalize(status='prediction_error', persist=self.persist_logs)
            friendly = (
                'El servicio de predicción de ReviewIQ no está disponible en este momento, '
                'por lo que no puedo emitir una clasificación verificable de estrellas ni fabricar un resultado estimado. '
                f'Detalle técnico registrado: {exc} (código: {exc.code}, ejecución: {trace.run_id}). '
                'Por favor verifica el estado en /api/v1/health/ e intenta nuevamente.'
            )
            return self._build_response(
                status='prediction_error',
                answer=friendly,
                log_record=log_record,
            )

        except LLMUnavailableError as exc:
            trace.record_error(stage='llm', code=exc.code, message=str(exc))
            log_record = trace.finalize(status='llm_error', persist=self.persist_logs)
            friendly = (
                'No fue posible completar la decisión del modelo de lenguaje en este momento. '
                f'Detalle: {exc} (ejecución: {trace.run_id}).'
            )
            return self._build_response(
                status='llm_error',
                answer=friendly,
                log_record=log_record,
            )

    @staticmethod
    def _build_response(
        *,
        status: str,
        answer: str,
        log_record: dict[str, Any],
        collected: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        collected = collected or {}
        return {
            'run_id': log_record['run_id'],
            'status': status,
            'route': log_record['route'],
            'patterns_activated': log_record['patterns_activated'],
            'answer': answer,
            'prediction': collected.get('prediction'),
            'dimensions': collected.get('dimensions'),
            'playbook': collected.get('playbook'),
            'metrics': collected.get('metrics'),
            'entity_reputation': collected.get('entity_reputation'),
            'playstore_search': collected.get('playstore_search'),
            'playstore_reviews': collected.get('playstore_reviews'),
            'catalog_reviews': collected.get('catalog_reviews'),
            'trace': log_record,
        }
