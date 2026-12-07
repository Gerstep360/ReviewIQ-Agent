"""Backfill controlado de procedencia y diagnóstico con el predictor real.

No exponer este comando como herramienta del LLM.
"""

from __future__ import annotations

import math
import uuid
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from backend.api.service import model_service
from backend.apps.reviewiq.dimensions import DIMENSION_VERSION, puntuar_dimensiones
from backend.apps.reviewiq.models import ComentarioCrudo, DiagnosticoIQ


class Command(BaseCommand):
    help = 'Completa o reanaliza diagnósticos de ComentarioCrudo con el modelo ML activo y su procedencia.'

    def add_arguments(self, parser):
        parser.add_argument('--entity', type=str, default=None, help='UUID o nombre exacto de la entidad.')
        parser.add_argument('--limit', type=int, default=0, help='Máximo de comentarios a procesar (0 = sin tope).')
        parser.add_argument('--batch-size', type=int, default=50, help='Tamaño de lote para inferencia.')
        parser.add_argument('--dry-run', action='store_true', help='Inventaría faltantes sin modificar la BD.')
        parser.add_argument('--resume', action='store_true', help='Procesa solo registros sin procedencia o con otra versión.')
        parser.add_argument('--force', action='store_true', help='Reanaliza incluso registros con la versión actual.')

    def handle(self, *args, **options):
        batch_size = max(1, min(int(options['batch_size']), 200))
        limit = max(0, int(options['limit']))
        dry_run = bool(options['dry_run'])
        force = bool(options['force'])

        model_service.start()
        predictor = model_service.require_predictor()
        active_model_id = predictor.manifest['model_id']

        qs = ComentarioCrudo.objects.select_related('entidad', 'diagnostico').order_by('id')
        if options['entity']:
            ent = options['entity'].strip()
            try:
                ent_uuid = uuid.UUID(ent)
                qs = qs.filter(entidad__id=ent_uuid)
            except ValueError:
                qs = qs.filter(entidad__nombre__iexact=ent)

        if not force:
            qs = qs.filter(
                Q(diagnostico__isnull=True)
                | Q(diagnostico__model_id__isnull=True)
                | Q(diagnostico__dimension_version__isnull=True)
                | Q(diagnostico__dimensiones_detectadas__isnull=True)
                | ~Q(diagnostico__model_id=active_model_id)
                | ~Q(diagnostico__dimension_version=DIMENSION_VERSION)
            )

        total_candidates = qs.count()
        if limit > 0:
            qs = qs[:limit]

        self.stdout.write(
            f'Inventario backfill: model_id={active_model_id}, dimension_version={DIMENSION_VERSION}, '
            f'candidatos={total_candidates}, limite={limit or "todos"}, dry_run={dry_run}'
        )
        if dry_run or total_candidates == 0:
            return

        processed = 0
        failed = 0
        rows = list(qs)

        for start in range(0, len(rows), batch_size):
            if model_service.model_id != active_model_id:
                raise CommandError('La versión activa del modelo cambió durante el backfill; abortando.')

            chunk = rows[start:start + batch_size]
            for comentario in chunk:
                texto = (comentario.texto or '').strip()
                if not texto:
                    failed += 1
                    continue
                try:
                    with model_service.inference() as active_pred:
                        raw = active_pred.predict([texto])[0]
                    stars = int(raw['stars'])
                    probs = {str(k): round(float(v), 6) for k, v in raw['probabilities'].items()}
                    if not (1 <= stars <= 5) or set(probs) != {'1', '2', '3', '4', '5'}:
                        raise ValueError('Contrato de predicción inválido.')
                    if not all(math.isfinite(v) and v >= 0.0 for v in probs.values()) or not math.isclose(
                        sum(probs.values()), 1.0, abs_tol=1e-3
                    ):
                        raise ValueError('Probabilidades fuera de contrato.')
                    confianza = float(probs[str(stars)])
                    scores = puntuar_dimensiones(texto, stars, probs)
                except Exception as exc:
                    failed += 1
                    self.stderr.write(f'Error en comentario {comentario.id}: {type(exc).__name__}: {exc}')
                    continue

                with transaction.atomic():
                    DiagnosticoIQ.objects.update_or_create(
                        comentario=comentario,
                        defaults={
                            'estrellas_predichas': stars,
                            'probabilidad_mayor': confianza,
                            'sentimiento_global': scores['sentimiento_global'],
                            'model_id': raw.get('model_id') or active_model_id,
                            'dimension_version': DIMENSION_VERSION,
                            'probabilidades': probs,
                            'dimensiones_detectadas': scores['dimensiones_detectadas'],
                            'fecha_reanalisis': timezone.now(),
                            'atencion_cliente_score': scores['atencion_cliente_score'],
                            'envio_logistica_score': scores['envio_logistica_score'],
                            'calidad_producto_score': scores['calidad_producto_score'],
                            'precio_valor_score': scores['precio_valor_score'],
                            'ux_bugs_score': scores['ux_bugs_score'],
                        },
                    )
                processed += 1

        self.stdout.write(
            self.style.SUCCESS(
                f'Backfill completado: procesados={processed}, fallidos={failed}, model_id={active_model_id}'
            )
        )
