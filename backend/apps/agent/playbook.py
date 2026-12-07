"""Playbook operativo de respuesta comercial para reseñas en español.

Provee protocolos estructurados por nivel de severidad (1-5 estrellas) y por
cada una de las 5 dimensiones comerciales de ReviewIQ, permitiendo que la etapa
de síntesis del agente cite secciones verificables.
"""

SEVERITY_PROTOCOLS = {
    'critico': {
        'section_id': 'SEC-SEV-CRITICO',
        'title': 'Protocolo de Contención y Recuperación (1–2 estrellas)',
        'sla_hours': 4,
        'tone': 'Empático, breve y directo (formato respuesta pública en Google Play Console, sin encabezados de correo).',
        'guidelines': [
            'Reconocer el inconveniente específico reportado por el usuario en su reseña de Google Play y ofrecer disculpas concretas.',
            'Indicar un canal directo de soporte dentro de la app o correo de atención para resolver el caso en menos de 4 horas.',
            'Ofrecer revisión, reembolso o solución según la política de la aplicación cuando aplique.',
            'Escalar internamente la alerta al equipo técnico u operativo correspondiente.',
        ],
    },
    'neutro': {
        'section_id': 'SEC-SEV-NEUTRO',
        'title': 'Protocolo de Conversión y Mejora (3 estrellas)',
        'sla_hours': 24,
        'tone': 'Agradecido, constructivo y enfocado en cerrar brechas puntuales.',
        'guidelines': [
            'Agradecer la opinión equilibrada destacando los aspectos positivos valorados.',
            'Abordar de forma concreta el punto de fricción señalado por el usuario.',
            'Informar mejoras en curso o invitar a compartir detalles adicionales para elevar la experiencia.',
        ],
    },
    'positivo': {
        'section_id': 'SEC-SEV-POSITIVO',
        'title': 'Protocolo de Fidelización y Promoción (4–5 estrellas)',
        'sla_hours': 48,
        'tone': 'Cercano, agradecido y reforzando el valor percibido.',
        'guidelines': [
            'Agradecer de manera personalizada haciendo referencia al atributo elogiado.',
            'Reforzar el compromiso de mantener el estándar de calidad y servicio.',
            'Invitar al cliente a volver a utilizar el servicio o explorar funcionalidades relacionadas.',
        ],
    },
}

DIMENSION_PROTOCOLS = {
    'atencion_cliente': {
        'section_id': 'SEC-DIM-ATENCION',
        'title': 'Atención al Cliente y Soporte',
        'owner': 'Equipo de Experiencia al Cliente (CX)',
        'actions': [
            'Revisar el historial de interacción del ticket o canal de atención involucrado.',
            'Asignar un agente senior para seguimiento personalizado si la calificación es <= 2 estrellas.',
            'Reforzar guiones de respuesta y tiempos de primera respuesta.',
        ],
    },
    'envio_logistica': {
        'section_id': 'SEC-DIM-ENVIO',
        'title': 'Envío, Entrega y Logística',
        'owner': 'Operaciones y Logística',
        'actions': [
            'Auditar la trazabilidad del pedido y tiempos de despacho con el courier o repartidor.',
            'Verificar integridad del embalaje y notificaciones de estado en tiempo real.',
            'Evaluar reembolso de costo de envío ante retrasos significativos.',
        ],
    },
    'calidad_producto': {
        'section_id': 'SEC-DIM-CALIDAD',
        'title': 'Calidad del Producto o Servicio',
        'owner': 'Control de Calidad y Producto',
        'actions': [
            'Registrar el incidente en el lote/proveedor correspondiente para inspección.',
            'Activar política de cambio, garantía o reposición si el producto llegó defectuoso o incompleto.',
            'Contrastar la descripción publicada con el producto entregado.',
        ],
    },
    'precio_valor': {
        'section_id': 'SEC-DIM-PRECIO',
        'title': 'Relación Precio y Valor Percibido',
        'owner': 'Equipo Comercial y Pricing',
        'actions': [
            'Verificar posibles cobros duplicados, recargos inesperados o promociones no aplicadas.',
            'Comunicar de forma transparente el desglose de tarifas y beneficios incluidos.',
            'Analizar competitividad de precios frente a entidades comparables en modo Versus.',
        ],
    },
    'ux_bugs': {
        'section_id': 'SEC-DIM-UX',
        'title': 'Estabilidad Digital y UX/Bugs',
        'owner': 'Ingeniería de Software / Producto Digital',
        'actions': [
            'Solicitar versión de la app y sistema operativo para reproducir el fallo reportado.',
            'Crear ticket técnico priorizado para cierres inesperados, lentitud o errores de login.',
            'Validar la corrección en la siguiente actualización y notificar al usuario afectado.',
        ],
    },
}


def get_severity_key(stars: int) -> str:
    if stars <= 2:
        return 'critico'
    if stars == 3:
        return 'neutro'
    return 'positivo'


def lookup_playbook(stars: int, dimensions: list[str] | None = None) -> dict:
    """Recupera las secciones relevantes del playbook comercial."""
    severity_key = get_severity_key(stars)
    severity_section = SEVERITY_PROTOCOLS[severity_key]

    matched_dimensions = []
    seen = set()
    for dim in dimensions or []:
        if dim in DIMENSION_PROTOCOLS and dim not in seen:
            seen.add(dim)
            matched_dimensions.append(DIMENSION_PROTOCOLS[dim])

    cited_sections = [f"{severity_section['section_id']} ({severity_section['title']})"]
    cited_sections.extend(f"{item['section_id']} ({item['title']})" for item in matched_dimensions)

    return {
        'severity_level': severity_key,
        'severity_protocol': severity_section,
        'dimension_protocols': matched_dimensions,
        'cited_sections': cited_sections,
    }
