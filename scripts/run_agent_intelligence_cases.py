"""Ejecuta los casos en vivo de Inteligencia Comercial (CU-26..CU-29 + desambiguación)
contra ReviewIQ-Agent real (NVIDIA NIM + modelo ML congelado + base de datos Django)
y guarda evidencia verificable en reports/agent_intelligence_evidence.json.

Uso:
    .\\venv\\Scripts\\python.exe scripts\\run_agent_intelligence_cases.py
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings')

import django

django.setup()

from backend.apps.agent.orchestrator import ReviewIQAgent
from backend.apps.reviewiq.dimensions import DIMENSION_VERSION
from backend.apps.reviewiq.intelligence.provenance import get_active_model_id
from backend.apps.reviewiq.models import ComentarioCrudo, DiagnosticoIQ, Entidad

REPORT_PATH = BASE_DIR / 'reports' / 'agent_intelligence_evidence.json'


def ensure_demo_catalog() -> dict[str, str]:
    """Asegura entidades demostrativas consistentes en BD (idempotente) para evidenciar CU-26..CU-29."""
    model_id = get_active_model_id()
    specs = [
        (
            'DemoDelivery Norte',
            'demo.delivery.norte',
            'delivery',
            [
                (datetime(2026, 2, 10, tzinfo=timezone.utc), 1, 'El pedido tardó dos horas en llegar y la comida llegó fría.', ['envio_logistica', 'calidad_producto']),
                (datetime(2026, 2, 12, tzinfo=timezone.utc), 1, 'Demoró dos horas el pedido en llegar y todo llegó frío.', ['envio_logistica']),
                (datetime(2026, 2, 14, tzinfo=timezone.utc), 1, 'El pedido tardó demasiado en llegar y la comida estaba fría.', ['envio_logistica', 'calidad_producto']),
                (datetime(2026, 2, 18, tzinfo=timezone.utc), 1, 'Tardó casi dos horas en llegar el pedido y llegó frío.', ['envio_logistica']),
                (datetime(2026, 2, 20, tzinfo=timezone.utc), 2, 'La app se cierra al intentar pagar con tarjeta.', ['ux_bugs']),
                (datetime(2026, 2, 22, tzinfo=timezone.utc), 2, 'Se cierra la app cada vez que intento pagar con tarjeta.', ['ux_bugs']),
                (datetime(2026, 2, 24, tzinfo=timezone.utc), 2, 'Error al pagar con tarjeta, la app se cierra sola.', ['ux_bugs']),
                (datetime(2026, 2, 25, tzinfo=timezone.utc), 2, 'Cuando quiero pagar con tarjeta la app se cierra.', ['ux_bugs']),
                (datetime(2026, 2, 26, tzinfo=timezone.utc), 4, 'Buen servicio en general, aunque puede mejorar el tiempo.', ['atencion_cliente']),
                (datetime(2026, 2, 27, tzinfo=timezone.utc), 5, 'Excelente atención y soporte muy amable.', ['atencion_cliente']),
                # Marzo vacío a propósito para verificar null sin interpolación en CU-29
                (datetime(2026, 4, 5, tzinfo=timezone.utc), 4, 'Mejoró mucho el envío y llegó caliente.', ['envio_logistica', 'calidad_producto']),
                (datetime(2026, 4, 8, tzinfo=timezone.utc), 5, 'Entrega rápida y excelente comida.', ['envio_logistica', 'calidad_producto']),
                (datetime(2026, 4, 10, tzinfo=timezone.utc), 5, 'Todo llegó a tiempo y muy buena atención.', ['envio_logistica', 'atencion_cliente']),
                (datetime(2026, 4, 12, tzinfo=timezone.utc), 4, 'Buena app y envío correcto.', ['envio_logistica', 'ux_bugs']),
                (datetime(2026, 4, 14, tzinfo=timezone.utc), 5, 'Muy recomendable, entrega puntual.', ['envio_logistica']),
                (datetime(2026, 4, 16, tzinfo=timezone.utc), 4, 'Pedido completo y entrega rápida.', ['envio_logistica']),
                (datetime(2026, 4, 18, tzinfo=timezone.utc), 5, 'Excelente calidad y atención al cliente.', ['calidad_producto', 'atencion_cliente']),
                (datetime(2026, 4, 20, tzinfo=timezone.utc), 4, 'Sin problemas al pagar con tarjeta esta vez.', ['ux_bugs']),
                (datetime(2026, 4, 22, tzinfo=timezone.utc), 5, 'Muy buena experiencia de compra.', ['calidad_producto']),
                (datetime(2026, 4, 24, tzinfo=timezone.utc), 4, 'Rápido y confiable.', ['envio_logistica']),
            ],
        ),
        (
            'DemoDelivery Sur',
            'demo.delivery.sur',
            'delivery',
            [
                (datetime(2026, 2, 11, tzinfo=timezone.utc), 5, 'Entrega puntual y excelente calidad de producto.', ['envio_logistica', 'calidad_producto']),
                (datetime(2026, 2, 15, tzinfo=timezone.utc), 5, 'Atención al cliente rápida y muy cordial.', ['atencion_cliente']),
                (datetime(2026, 2, 19, tzinfo=timezone.utc), 4, 'Buena relación precio valor y entrega correcta.', ['precio_valor', 'envio_logistica']),
                (datetime(2026, 2, 21, tzinfo=timezone.utc), 5, 'La app funciona estable sin errores.', ['ux_bugs']),
                (datetime(2026, 2, 24, tzinfo=timezone.utc), 4, 'Comida caliente y rápida entrega.', ['envio_logistica', 'calidad_producto']),
                (datetime(2026, 4, 6, tzinfo=timezone.utc), 5, 'Siempre puntuales y excelente soporte.', ['envio_logistica', 'atencion_cliente']),
                (datetime(2026, 4, 10, tzinfo=timezone.utc), 5, 'Muy buena experiencia y buen precio.', ['precio_valor']),
                (datetime(2026, 4, 14, tzinfo=timezone.utc), 4, 'App intuitiva y entrega sin demoras.', ['ux_bugs', 'envio_logistica']),
                (datetime(2026, 4, 18, tzinfo=timezone.utc), 5, 'Excelente servicio de delivery.', ['envio_logistica']),
                (datetime(2026, 4, 22, tzinfo=timezone.utc), 4, 'Buena comida y atención.', ['calidad_producto', 'atencion_cliente']),
            ],
        ),
    ]

    entity_ids: dict[str, str] = {}
    for nombre, ext_id, cat, rows in specs:
        ent, _ = Entidad.objects.get_or_create(
            identificador_externo=ext_id,
            defaults={'nombre': nombre, 'categoria': cat, 'tipo_fuente': 'playstore'},
        )
        entity_ids[nombre] = str(ent.id)
        for idx, (dt, stars, txt, dims) in enumerate(rows):
            rev_ext = f'{ext_id}-rev-{idx + 1}'
            c, created = ComentarioCrudo.objects.get_or_create(
                entidad=ent,
                identificador_externo_resena=rev_ext,
                defaults={
                    'texto': txt,
                    'estrellas_origen': stars,
                    'fecha_publicacion': dt,
                },
            )
            if not hasattr(c, 'diagnostico'):
                scores = {
                    k: (1.0 if stars >= 4 else -1.0) if k in dims else 0.0
                    for k in ('atencion_cliente', 'envio_logistica', 'calidad_producto', 'precio_valor', 'ux_bugs')
                }
                DiagnosticoIQ.objects.create(
                    comentario=c,
                    estrellas_predichas=stars,
                    probabilidad_mayor=0.88,
                    sentimiento_global='positivo' if stars >= 4 else ('negativo' if stars <= 2 else 'neutro'),
                    atencion_cliente_score=scores['atencion_cliente'],
                    envio_logistica_score=scores['envio_logistica'],
                    calidad_producto_score=scores['calidad_producto'],
                    precio_valor_score=scores['precio_valor'],
                    ux_bugs_score=scores['ux_bugs'],
                    model_id=model_id,
                    dimension_version=DIMENSION_VERSION,
                    probabilidades={str(k): (0.88 if k == stars else 0.03) for k in range(1, 6)},
                    dimensiones_detectadas=dims,
                )
    return entity_ids


def run_cases() -> dict:
    entity_ids = ensure_demo_catalog()
    agent = ReviewIQAgent(persist_logs=True)

    cases = [
        {
            'id': 'INT-CP-01',
            'cu': 'CU-26',
            'name': 'Comparación competitiva entre dos entidades del catálogo',
            'prompt': 'Compara la reputación de DemoDelivery Norte y DemoDelivery Sur entre 2026-02-01 y 2026-05-01.',
            'expected_route': 'competitor_comparison',
            'expected_kind': 'comparison',
        },
        {
            'id': 'INT-CP-02',
            'cu': 'CU-28',
            'name': 'Detección de problemas recurrentes en reseñas negativas',
            'prompt': 'Detecta los problemas recurrentes en las reseñas negativas de DemoDelivery Norte entre 2026-02-01 y 2026-05-01.',
            'expected_route': 'recurring_issues',
            'expected_kind': 'recurring_issues',
        },
        {
            'id': 'INT-CP-03',
            'cu': 'CU-27',
            'name': 'Generación de plan de mejora comercial priorizado',
            'prompt': 'Genera un plan de mejora comercial priorizado para DemoDelivery Norte entre 2026-02-01 y 2026-05-01 con el objetivo de reducir demoras de entrega.',
            'expected_route': 'improvement_plan',
            'expected_kind': 'improvement_plan',
        },
        {
            'id': 'INT-CP-04',
            'cu': 'CU-29',
            'name': 'Evolución temporal mensual con periodo vacío null sin interpolación',
            'prompt': 'Muestra la evolución temporal mensual de reputación de DemoDelivery Norte entre 2026-02-01 y 2026-05-01.',
            'expected_route': 'reputation_evolution',
            'expected_kind': 'evolution',
        },
        {
            'id': 'INT-CP-05',
            'cu': 'CU-26/Desambiguación',
            'name': 'Consulta ambigua solicita aclaración sin elegir silenciosamente',
            'prompt': 'Detecta los problemas recurrentes de DemoDelivery entre 2026-02-01 y 2026-05-01.',
            'expected_route': 'recurring_issues',
            'expected_status': 'need_more_info',
        },
    ]

    results = []
    for case in cases:
        print(f"==> Ejecutando {case['id']} ({case['cu']}): {case['name']}")
        out = agent.run(case['prompt'])
        analytics = out.get('analytics')
        passed = True
        if 'expected_status' in case:
            passed = out['status'] == case['expected_status']
        else:
            passed = (
                out['status'] == 'ok'
                and out['route'] == case['expected_route']
                and isinstance(analytics, dict)
                and analytics.get('kind') == case['expected_kind']
            )
        results.append({
            'case_id': case['id'],
            'cu': case['cu'],
            'name': case['name'],
            'prompt': case['prompt'],
            'passed': passed,
            'run_id': out['run_id'],
            'status': out['status'],
            'route': out['route'],
            'patterns_activated': out['patterns_activated'],
            'tool_calls_count': out['trace']['tool_calls_count'],
            'tools_used': [tc['tool'] for tc in out['trace']['tool_calls']],
            'total_ms': out['trace']['total_ms'],
            'analytics_kind': analytics.get('kind') if isinstance(analytics, dict) else None,
            'analytics_status': analytics.get('status') if isinstance(analytics, dict) else None,
            'sample_hash': (analytics.get('provenance') or {}).get('sample_hash') if isinstance(analytics, dict) else None,
            'model_id': (analytics.get('provenance') or {}).get('model_id') if isinstance(analytics, dict) else None,
            'n_used': (analytics.get('quality') or {}).get('n_used') if isinstance(analytics, dict) else None,
            'answer_excerpt': out['answer'][:600],
        })
        print(
            f"    status={out['status']} route={out['route']} kind={results[-1]['analytics_kind']} "
            f"tools={results[-1]['tools_used']} passed={passed} ms={out['trace']['total_ms']}"
        )

    summary = {
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'demo_entities': entity_ids,
        'total_cases': len(results),
        'passed_cases': sum(1 for r in results if r['passed']),
        'results': results,
    }
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f"\nEvidencia guardada en {REPORT_PATH} ({summary['passed_cases']}/{summary['total_cases']} PASS)")
    return summary


if __name__ == '__main__':
    data = run_cases()
    sys.exit(0 if data['passed_cases'] == data['total_cases'] else 1)
