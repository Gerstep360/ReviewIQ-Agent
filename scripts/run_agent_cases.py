#!/usr/bin/env python
"""Runner reproducible de los 5 casos de prueba obligatorios de ReviewIQ-Agent.

Ejecuta los 5 escenarios contra el agente real (NVIDIA NIM + clasificador real
del primer parcial `model_service`) y guarda las evidencias y trazas completas
en `reports/agent_test_evidence.json`.

Uso:
    python scripts/run_agent_cases.py
"""

from __future__ import annotations

import json
import os
import sys
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings')

import django  # noqa: E402

django.setup()

from django.conf import settings  # noqa: E402
from backend.api.exceptions import ModelUnavailable  # noqa: E402
from backend.apps.agent.orchestrator import ReviewIQAgent  # noqa: E402


class SimulatedDownPredictorService:
    """Simula caída controlada del servicio predictivo para el Caso 5."""

    @contextmanager
    def inference(self):
        raise ModelUnavailable(
            'Simulación de fallo: el modelo predictivo no está disponible o el paquete falló al cargarse.'
        )
        yield  # pragma: no cover

    def metrics(self):
        raise ModelUnavailable('Simulación de fallo: métricas no disponibles.')


CASES = [
    {
        'case_id': 'CASO-1',
        'title': 'Solicitud válida con el modelo del primer parcial (Diagnóstico completo)',
        'input': (
            'Analiza esta reseña de Google Play de una app de delivery y propón la respuesta del desarrollador: '
            '"La app se traba al pagar, el pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."'
        ),
        'expected': (
            'El Router deriva a `review_diagnosis`, ejecuta la herramienta real `predict_review_stars` '
            '(1–2 estrellas con probabilidades reales y model_id), `analyze_review_dimensions` '
            '(envio_logistica, calidad_producto, atencion_cliente) y `retrieve_response_playbook` '
            '(SEC-SEV-CRITICO); finalmente el encadenamiento redacta diagnóstico, borrador de respuesta y acciones.'
        ),
        'simulate_predictor_down': False,
        'check': lambda res: (
            res['status'] == 'ok'
            and res['route'] == 'review_diagnosis'
            and res['prediction'] is not None
            and res['prediction']['stars'] in (1, 2)
            and any(t['tool'] == 'predict_review_stars' and t['status'] == 'ok' for t in res['trace']['tool_calls'])
            and 'Patrón 7 · Router y especialistas' in res['patterns_activated']
            and 'Patrón 4 · Prompt chaining' in res['patterns_activated']
        ),
    },
    {
        'case_id': 'CASO-2',
        'title': 'Ruta alternativa / Segundo patrón (Consulta de métricas reales del modelo)',
        'input': (
            '¿Qué métricas reales alcanza el clasificador de ReviewIQ en el conjunto de test '
            'y cómo se compara LogisticRegression frente a MultinomialNB?'
        ),
        'expected': (
            'El Router activa la ruta alternativa `reputation_consult` (sin invocar `predict_review_stars`), '
            'ejecuta `get_model_metrics` y encadena la síntesis final reportando cifras reales '
            '(macro-F1, accuracy, MAE y comparación entre modelos).'
        ),
        'simulate_predictor_down': False,
        'check': lambda res: (
            res['status'] == 'ok'
            and res['route'] == 'reputation_consult'
            and res['prediction'] is None
            and res['metrics'] is not None
            and any(t['tool'] == 'get_model_metrics' and t['status'] == 'ok' for t in res['trace']['tool_calls'])
            and 'Patrón 4 · Prompt chaining' in res['patterns_activated']
        ),
    },
    {
        'case_id': 'CASO-3',
        'title': 'Solicitud incompleta que exige pedir información adicional',
        'input': 'Por favor clasifica la reseña de Google Play de mi app y redacta una respuesta del desarrollador.',
        'expected': (
            'El Router detecta que falta el texto de la reseña, elige `need_more_info`, '
            'no invoca ninguna herramienta (0 tool calls) y solicita el texto faltante al usuario.'
        ),
        'simulate_predictor_down': False,
        'check': lambda res: (
            res['status'] == 'need_more_info'
            and res['route'] == 'need_more_info'
            and res['trace']['tool_calls_count'] == 0
            and len(res['answer'].strip()) > 15
        ),
    },
    {
        'case_id': 'CASO-4',
        'title': 'Solicitud fuera de alcance del dominio definido',
        'input': '¿Puedes darme una receta paso a paso para preparar pasta carbonara?',
        'expected': (
            'El Router identifica que la petición está fuera del dominio de ReviewIQ, elige `out_of_scope`, '
            'no ejecuta ninguna herramienta (0 tool calls) y responde acotando su alcance.'
        ),
        'simulate_predictor_down': False,
        'check': lambda res: (
            res['status'] == 'out_of_scope'
            and res['route'] == 'out_of_scope'
            and res['trace']['tool_calls_count'] == 0
            and len(res['answer'].strip()) > 15
        ),
    },
    {
        'case_id': 'CASO-5',
        'title': 'Fallo del servicio de predicción con manejo de error y registro estructurado',
        'input': 'Analiza esta reseña: "La aplicación se cierra sola cada vez que intento pagar mi factura."',
        'expected': (
            'El Router deriva a `review_diagnosis` e intenta invocar `predict_review_stars`; '
            'ante la caída simulada del servicio predictivo, el agente captura el error, '
            'lo registra en `trace.errors` (`model_unavailable`) y entrega un mensaje claro al usuario sin inventar estrellas.'
        ),
        'simulate_predictor_down': True,
        'check': lambda res: (
            res['status'] == 'prediction_error'
            and res['prediction'] is None
            and len(res['trace']['errors']) >= 1
            and any(e['code'] == 'model_unavailable' for e in res['trace']['errors'])
            and 'no está disponible' in res['answer'].lower()
        ),
    },
]


def main() -> int:
    print('=' * 76)
    print('  ReviewIQ-Agent · Ejecución Reproducible de los 5 Casos Obligatorios')
    print(f'  Modelo LLM: {settings.NVIDIA_MODEL}')
    print(f'  Límite de herramientas: {settings.AGENT_MAX_TOOL_CALLS}')
    print('=' * 76)

    results = []
    all_passed = True

    for spec in CASES:
        print(f"\n[{spec['case_id']}] {spec['title']}")
        print(f"  Entrada: {spec['input']}")

        agent = ReviewIQAgent(
            prediction_service=SimulatedDownPredictorService() if spec['simulate_predictor_down'] else None,
            persist_logs=True,
        )
        res = agent.run(spec['input'])
        passed = bool(spec['check'](res))
        all_passed = all_passed and passed

        observed_summary = (
            f"status={res['status']}, route={res['route']}, "
            f"patterns={res['patterns_activated']}, "
            f"tools={[ (t['tool'], t['status']) for t in res['trace']['tool_calls'] ]}, "
            f"errors={[ e['code'] for e in res['trace']['errors'] ]}, "
            f"total_ms={res['trace']['total_ms']}"
        )
        if res.get('prediction'):
            p = res['prediction']
            observed_summary += f", stars={p['stars']}, p_stars={p['probabilities'][str(p['stars'])]}, model_id={p['model_id']}"

        print(f"  Estado:   {'PASS' if passed else 'FAIL'}")
        print(f"  Observado: {observed_summary}")
        print(f"  Respuesta: {res['answer'][:220].replace(chr(10), ' ')}...")

        results.append({
            'case_id': spec['case_id'],
            'title': spec['title'],
            'input': spec['input'],
            'expected': spec['expected'],
            'observed_summary': observed_summary,
            'passed': passed,
            'status': res['status'],
            'route': res['route'],
            'patterns_activated': res['patterns_activated'],
            'answer': res['answer'],
            'prediction': res['prediction'],
            'dimensions': res['dimensions'],
            'playbook_cited_sections': (res.get('playbook') or {}).get('cited_sections'),
            'metrics_summary': (
                {
                    'model_id': res['metrics'].get('model_id'),
                    'macro_f1': res['metrics'].get('macro_f1'),
                    'accuracy': res['metrics'].get('accuracy'),
                    'mae_stars': res['metrics'].get('mae_stars'),
                }
                if res.get('metrics')
                else None
            ),
            'trace': res['trace'],
        })

    output_path = BASE_DIR / 'reports' / 'agent_test_evidence.json'
    output_path.parent.mkdir(parents=True, exist_ok=True)
    report = {
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'llm_provider': settings.NVIDIA_BASE_URL,
        'llm_model': settings.NVIDIA_MODEL,
        'max_tool_calls': settings.AGENT_MAX_TOOL_CALLS,
        'all_passed': all_passed,
        'total_cases': len(results),
        'passed_cases': sum(1 for r in results if r['passed']),
        'cases': results,
    }
    output_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

    print('\n' + '=' * 76)
    print(f"  Resumen: {report['passed_cases']}/{report['total_cases']} casos aprobados.")
    print(f'  Evidencia guardada en: {output_path}')
    print('=' * 76)
    return 0 if all_passed else 1


if __name__ == '__main__':
    raise SystemExit(main())
