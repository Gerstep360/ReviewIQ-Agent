import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentPage } from '../pages/AgentPage'

const mockHealth = {
  status: 'ok',
  llm_configured: true,
  llm_base_url: 'https://integrate.api.nvidia.com/v1',
  llm_model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  router_model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
  max_tool_calls: 4,
  predictor_ready: true,
  model_id: 'reviewiq-test-model',
}

const mockAgentDiagnosis = {
  run_id: 'run-test001',
  status: 'ok',
  route: 'review_diagnosis',
  patterns_activated: [
    'Patrón 7 · Router y especialistas',
    'Patrón 1 · Tool use',
    'Patrón 4 · Prompt chaining',
  ],
  answer: '**Diagnóstico:** Calificación crítica de 1 estrella. Se recomienda aplicar SEC-SEV-CRITICO.',
  prediction: {
    stars: 1,
    label: 0,
    probabilities: { 1: 0.72, 2: 0.14, 3: 0.08, 4: 0.04, 5: 0.02 },
    model_id: 'reviewiq-test-model',
    inference_ms: 14.5,
    experimental: false,
  },
  dimensions: {
    sentimiento_global: 'negativo',
    dimensiones_detectadas: ['envio_logistica'],
    dimensiones_detalle: [{ key: 'envio_logistica', label: 'Envío y Logística' }],
    scores: {
      atencion_cliente: 0,
      envio_logistica: -0.86,
      calidad_producto: 0,
      precio_valor: 0,
      ux_bugs: 0,
    },
  },
  playbook: {
    severity_level: 'critico',
    severity_protocol: {
      section_id: 'SEC-SEV-CRITICO',
      title: 'Protocolo de Contención',
      sla_hours: 4,
      tone: 'Empático',
      guidelines: [],
    },
    dimension_protocols: [],
    cited_sections: ['SEC-SEV-CRITICO (Protocolo de Contención)'],
  },
  metrics: null,
  entity_reputation: null,
  trace: {
    run_id: 'run-test001',
    timestamp_utc: '2026-12-02T12:00:00Z',
    input_message: 'El envío tardó demasiado',
    route: 'review_diagnosis',
    decision_reason: 'Reseña comercial detectada.',
    patterns_activated: [
      'Patrón 7 · Router y especialistas',
      'Patrón 1 · Tool use',
      'Patrón 4 · Prompt chaining',
    ],
    llm_calls: [{ step: 'router', model: 'nvidia/nemotron-3.5-lightning-30b-a3b', duration_ms: 420, summary: 'route=review_diagnosis' }],
    tool_calls: [
      {
        step: 1,
        tool: 'predict_review_stars',
        arguments: { text: 'El envío tardó demasiado' },
        status: 'ok',
        duration_ms: 14.5,
        result: { stars: 1 },
        error: null,
      },
    ],
    tool_calls_count: 1,
    max_tool_calls: 4,
    errors: [],
    final_status: 'ok',
    total_ms: 980,
  },
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AgentPage — ReviewIQ-Agent UI', () => {
  it('renderiza estado del agente, ejecuta una solicitud y muestra predicción real + traza', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/agent/health/')) {
          return new Response(JSON.stringify(mockHealth), { status: 200 })
        }
        if (url.endsWith('/agent/run/')) {
          return new Response(JSON.stringify(mockAgentDiagnosis), { status: 200 })
        }
        return new Response(JSON.stringify({ count: 0, logs: [] }), { status: 200 })
      }),
    )

    render(<AgentPage />)
    expect(await screen.findByText('Agente operativo')).toBeTruthy()

    const textarea = screen.getByLabelText('Solicitud para ReviewIQ-Agent')
    fireEvent.change(textarea, { target: { value: 'El envío tardó demasiado' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar a ReviewIQ-Agent/i }))

    expect(await screen.findByText('1/5')).toBeTruthy()
    expect(screen.getByText('Patrón 7 · Router y especialistas')).toBeTruthy()
    expect(screen.getByText('Patrón 1 · Tool use')).toBeTruthy()
    expect(screen.getByText('Patrón 4 · Prompt chaining')).toBeTruthy()
    expect(screen.getByText('Envío y Logística')).toBeTruthy()
    expect(screen.getAllByText(/run-test001/).length).toBeGreaterThanOrEqual(1)
  })

  it('muestra respuesta clara y registro de error cuando el servicio de predicción devuelve 503', async () => {
    const mockErrorResponse = {
      ...mockAgentDiagnosis,
      run_id: 'run-err503',
      status: 'prediction_error',
      prediction: null,
      dimensions: null,
      playbook: null,
      answer: 'El servicio de predicción de ReviewIQ no está disponible en este momento.',
      trace: {
        ...mockAgentDiagnosis.trace,
        run_id: 'run-err503',
        final_status: 'prediction_error',
        errors: [{ stage: 'prediction_tool', code: 'model_unavailable', message: 'Modelo caído' }],
      },
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/agent/health/')) {
          return new Response(JSON.stringify(mockHealth), { status: 200 })
        }
        if (url.endsWith('/agent/run/')) {
          return new Response(JSON.stringify(mockErrorResponse), { status: 503 })
        }
        return new Response(JSON.stringify({ count: 0, logs: [] }), { status: 200 })
      }),
    )

    render(<AgentPage />)
    const textarea = screen.getByLabelText('Solicitud para ReviewIQ-Agent')
    fireEvent.change(textarea, { target: { value: 'Reseña de prueba con fallo' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar a ReviewIQ-Agent/i }))

    expect(
      await screen.findByText(/El servicio de predicción de ReviewIQ no está disponible/i),
    ).toBeTruthy()
    expect(screen.getAllByText(/run-err503/).length).toBeGreaterThanOrEqual(1)
  })
})
