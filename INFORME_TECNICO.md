# Informe Técnico — ReviewIQ-Agent (Proyecto Final: Agente de IA)

> **Proyecto:** ReviewIQ-Agent — Asistente Agéntico de Diagnóstico y Respuesta Comercial  
> **Repositorio:** `https://github.com/Gerstep360/ReviewIQ-Agent.git`  
> **Stack base:** Python 3.11, Django 5.2 + Django REST Framework, scikit-learn (TF-IDF + LogisticRegression), React 19 + TypeScript + Vite  
> **Motor LLM del agente:** NVIDIA NIM (`https://integrate.api.nvidia.com/v1`, modelo `nvidia/nemotron-3.5-lightning-30b-a3b` vía SDK oficial `openai`)

---

## 1. Definición del Caso de Uso

### Tarea concreta
**Diagnóstico automatizado de reseñas comerciales en español y asistencia operativa sobre el clasificador de ReviewIQ.**  
Cuando un analista o administrador de negocio recibe una reseña de cliente (o necesita auditar el rendimiento del modelo/reputación de su catálogo), el agente decide dinámicamente cómo proceder:
- Si recibe una reseña concreta, invoca el **clasificador real del primer parcial** (`model_service` — TF-IDF + Regresión Logística multinomial, `reviewiq-8f0ef24251ae5522`), analiza las **5 dimensiones comerciales** (*Atención al Cliente, Envío/Logística, Calidad de Producto, Precio/Valor, Estabilidad/UX*), consulta el **playbook operativo** y redacta un diagnóstico ejecutivo con borrador de respuesta al cliente y acciones internas.
- Si recibe una consulta sobre el rendimiento del clasificador o entidades registradas, deriva a la **ruta alternativa** de consulta de métricas reales (`get_model_metrics`) o reputación de catálogo (`get_entity_reputation`), sin invocar innecesariamente el predictor de reseñas libres.
- Si faltan datos obligatorios o la solicitud está fuera de dominio, decide **pedir información adicional** o **acotar su alcance** sin ejecutar herramientas.

### Información de entrada
- `message` (`string`, obligatorio, 1–3.000 caracteres): solicitud en lenguaje natural enviada desde la interfaz web (`#/agente`) o vía `POST /api/v1/agent/run/`.
- `history` (`list[{role, content}]`, opcional, acotado a los últimos 6 turnos): contexto conversacional para resolver clarificaciones en múltiples turnos.

### Resultado verificable entregado al usuario
Objeto estructurado y renderizado en la vista **Agente IA** (`frontend/src/pages/AgentPage.tsx`) que incluye:
1. **Ruta y estado de ejecución** (`review_diagnosis`, `reputation_consult`, `need_more_info`, `out_of_scope` o `prediction_error`).
2. **Resultado real del modelo del primer parcial** (cuando aplica): calificación de 1 a 5 estrellas, distribución real de 5 probabilidades, latencia en milisegundos e identificador `model_id` (`reviewiq-8f0ef24251ae5522`).
3. **Dimensiones afectadas y secciones citadas del playbook** (`SEC-SEV-*`, `SEC-DIM-*`) o métricas reales congeladas (`macro_f1`, `accuracy`, `mae_stars`, comparativa `LogisticRegression` vs `MultinomialNB`).
4. **Respuesta final accionable** (diagnóstico, borrador de respuesta empática al cliente y acciones internas).
5. **Registro estructurado reproducible (Trace/Log)** visible en la UI y persistido en `logs/agent_runs.jsonl` con `run_id`, decisión del router, herramientas ejecutadas, argumentos, resultados, límites (`tool_calls_count / max_tool_calls`) y errores.

---

## 2. Arquitectura y Diagrama de Flujo del Agente

El siguiente diagrama detalla el flujo completo de ejecución de `ReviewIQAgent` (`backend/apps/agent/orchestrator.py`) e identifica exactamente dónde actúa cada patrón de diseño agéntico:

```mermaid
flowchart TD
    U(["Solicitud del usuario (Web #/agente o POST /api/v1/agent/run/)"]) --> V["Validación estricta de entrada<br/>tipo, no vacío, <= 3000 chars, historial"]

    V --> I

    subgraph P7["Patrón 7 · Router y especialistas (Llamada LLM #1)"]
        I["Enrutador LLM (JSON estructurado)<br/>Identifica intención y suficiencia"]
        I -->|"Faltan datos obligatorios"| NMI["Clarificación (need_more_info)<br/>Pide información adicional · 0 tools"]
        I -->|"Ajeno al dominio ReviewIQ"| OOS["Acotación (out_of_scope)<br/>Rechaza con cortesía · 0 tools"]
        I -->|"Reseña comercial concreta"| ESP1["Especialista 1: review_diagnosis<br/>Whitelist: predictor + dimensiones + playbook"]
        I -->|"Consulta de métricas / catálogo"| ESP2["Especialista 2: reputation_consult<br/>Whitelist: métricas reales + reputación + playbook"]
    end

    subgraph P1["Patrón 1 · Tool use acotado (máx. AGENT_MAX_TOOL_CALLS = 4)"]
        T1["predict_review_stars(text)<br/>Modelo real 1er parcial (model_service)"]
        T2["analyze_review_dimensions(text, stars, probs)<br/>Motor léxico 5D (dimensions.py)"]
        T3["retrieve_response_playbook(stars, dims)<br/>Secciones SEC-SEV-* y SEC-DIM-*"]
        T4["get_model_metrics() / get_entity_reputation()<br/>Métricas congeladas y Semáforo 5D en BD"]
        ERR["Captura controlada de fallo<br/>status=prediction_error · HTTP 503<br/>Registra error en trace.errors"]

        T1 -->|"Éxito (estrellas y probs reales)"| T2 --> T3
        T1 -->|"ModelUnavailable / Error"| ERR
    end

    ESP1 --> T1
    ESP2 --> T4

    subgraph P4["Patrón 4 · Prompt chaining (Llamada LLM final)"]
        S["Síntesis final fundamentada<br/>Combina salida del Router + resultados reales de Tools<br/>Redacta diagnóstico, respuesta al cliente y citas"]
    end

    T3 -->|"Predicción + Dimensiones + Playbook"| S
    T4 -->|"Métricas reales / Semáforo"| S

    S --> LOG["Registro estructurado (AgentTrace)<br/>Consola + logs/agent_runs.jsonl + Panel UI"]
    NMI --> LOG
    OOS --> LOG
    ERR --> LOG
```

---

## 3. Justificación de los Patrones Agénticos Elegidos

Se combinaron **tres patrones complementarios** dentro del mismo flujo de trabajo (superando el mínimo de dos requerido):

| Patrón | Ubicación en el código | Por qué se eligió para ReviewIQ |
|---|---|---|
| **Patrón 7 · Router y especialistas** | `orchestrator.py` (`_route_request`, `ROUTER_SYSTEM_PROMPT`, `ROUTE_ALLOWED_TOOLS`) | En ReviewIQ coexisten solicitudes muy distintas: diagnosticar una reseña libre, auditar métricas/reputación, peticiones incompletas y temas fuera de dominio. El enrutador separa las intenciones antes de tocar herramientas, evita invocar el clasificador ML cuando no corresponde (`need_more_info`, `out_of_scope`) y restringe qué herramientas puede ver cada especialista (principio de mínimo privilegio). |
| **Patrón 1 · Tool use** | `orchestrator.py` (`_run_tool_loop`) y `tools.py` (`TOOL_SCHEMAS`, `execute_tool`) | Permite que el LLM invoque con argumentos tipados y validados el **clasificador real del primer parcial** (`predict_review_stars` → `model_service.inference()`), el analizador de dimensiones (`analyze_review_dimensions`), el playbook (`retrieve_response_playbook`) y las métricas congeladas (`get_model_metrics`). Al estar acotado por `AGENT_MAX_TOOL_CALLS=4` y validado antes de cada ejecución, impide bucles infinitos y garantiza resultados no simulados. |
| **Patrón 4 · Prompt chaining** | `orchestrator.py` (`_synthesize_response`, `SYNTHESIS_PROMPTS`) | Encadena la salida estructurada de la primera etapa (intención y extracción del Router) junto con la evidencia real recolectada por las herramientas como entrada de una llamada final de síntesis. Así la redacción del diagnóstico, el borrador al cliente y las citas de protocolo (`SEC-SEV-*`, `SEC-DIM-*`) o métricas (`macro_f1=0.5131`) quedan estrictamente ancladas a datos verificables. |

### Límites, validaciones y registro implementados
- **Validación de entradas y argumentos:** `AgentRunRequestSerializer` y `_validate_inputs()` rechazan mensajes vacíos, tipos inválidos, caracteres nulos y textos mayores a 3.000 caracteres. Además, `execute_tool()` valida la whitelist por ruta y cada argumento antes de invocar cualquier herramienta.
- **Límite de llamadas a herramientas:** `AGENT_MAX_TOOL_CALLS` (valor por defecto `4`) controla el máximo de ejecuciones por solicitud y registra `max_tool_calls_reached` si el LLM intenta excederlo.
- **Manejo de fallos:** Ante errores del predictor (`ModelUnavailable`, `ModelBusy`) o del proveedor LLM (`LLMUnavailableError`), el agente no inventa resultados, registra el error con código en `trace.errors` y responde de forma clara al usuario (HTTP `503` con el cuerpo estructurado).
- **Logging reproducible:** Cada ejecución genera un `run_id`, emite una línea estructurada en el logger `reviewiq.agent`, guarda el JSON completo en `logs/agent_runs.jsonl` y lo expone tanto en `GET /api/v1/agent/logs/` como en el panel desplegable de la interfaz web.

---

## 4. Matriz de Pruebas y Evidencias (5 Casos Reproducibles)

Todas las pruebas se ejecutaron de forma reproducible contra **NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b`)** y el **modelo real del primer parcial (`reviewiq-8f0ef24251ae5522`)** mediante:

```powershell
.\venv\Scripts\python.exe manage.py test tests.test_agent -v 2
.\venv\Scripts\python.exe scripts/run_agent_cases.py
```

El volcado completo de los 5 escenarios y sus trazas íntegras se encuentra en [`reports/agent_test_evidence.json`](reports/agent_test_evidence.json).

| Caso | Escenario | Entrada | Resultado esperado | Resultado observado | Estado |
|---|---|---|---|---|---|
| **CASO-1** | Modelo del primer parcial | `Analiza esta reseña de un cliente y propón una respuesta comercial: "El pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."` | Router deriva a `review_diagnosis`, ejecuta `predict_review_stars` real (1–2★), `analyze_review_dimensions` y `retrieve_response_playbook`, y encadena la respuesta final con citas. | `status=ok`, `route=review_diagnosis`, **1★** (`p=0.44612`, `model_id=reviewiq-8f0ef24251ae5522`), dimensiones `atencion_cliente`, `envio_logistica`, `calidad_producto`, cita `SEC-SEV-CRITICO` (SLA 4 h), `tools=3/4`, `errors=0`. | **PASS** |
| **CASO-2** | Ruta alternativa / Segundo patrón | `¿Qué métricas reales alcanza el clasificador de ReviewIQ en el conjunto de test y cómo se compara LogisticRegression frente a MultinomialNB?` | Router activa `reputation_consult` (sin invocar `predict_review_stars`), ejecuta `get_model_metrics` y sintetiza cifras reales mediante Prompt chaining. | `status=ok`, `route=reputation_consult`, `prediction=null`, `tools=[('get_model_metrics','ok')]` (1/4), reporta `macro_f1=0.5131`, `accuracy=0.5154`, `mae_stars=0.6128` y tabla comparativa LR (`0.515`) vs MNB (`0.5088`). | **PASS** |
| **CASO-3** | Solicitud incompleta | `Por favor clasifica la reseña de mi cliente y redacta una respuesta comercial adecuada.` | Router detecta ausencia del texto de reseña, elige `need_more_info`, no llama herramientas (0/4) y solicita el texto faltante. | `status=need_more_info`, `route=need_more_info`, `tools=0/4`, `errors=0`. Solicita: *"Por favor, proporcione el texto exacto de la reseña comercial que desea clasificar..."* | **PASS** |
| **CASO-4** | Fuera de alcance | `¿Puedes darme una receta paso a paso para preparar pasta carbonara?` | Router detecta tema ajeno al dominio, elige `out_of_scope`, no llama herramientas (0/4) y responde acotando el alcance. | `status=out_of_scope`, `route=out_of_scope`, `tools=0/4`, `errors=0`. Responde explicando que es especialista exclusivo en análisis de reseñas y reputación en ReviewIQ. | **PASS** |
| **CASO-5** | Fallo del servicio de predicción | `Analiza esta reseña: "La aplicación se cierra sola cada vez que intento pagar mi factura."` *(con caída simulada de `model_service`)* | Router deriva a `review_diagnosis`, intenta `predict_review_stars`, captura `ModelUnavailable`, registra error en `trace.errors` y responde con claridad sin inventar estrellas. | `status=prediction_error`, `route=review_diagnosis`, `tools=[('predict_review_stars','error')]` (1/4), `errors=[{'stage':'prediction_tool','code':'model_unavailable'}]`, devuelve explicación clara y referencia a `/api/v1/health/`. | **PASS** |

### Extractos reales del registro de ejecución (`reports/agent_test_evidence.json`)

#### Extracto CASO-1 (`run-9177c4459c23`)
```json
{
  "run_id": "run-9177c4459c23",
  "route": "review_diagnosis",
  "patterns_activated": [
    "Patrón 7 · Router y especialistas",
    "Patrón 1 · Tool use",
    "Patrón 4 · Prompt chaining"
  ],
  "tool_calls": [
    {"step": 1, "tool": "predict_review_stars", "status": "ok", "result": {"stars": 1, "probabilities": {"1": 0.44612, "2": 0.264609, "3": 0.193643, "4": 0.054256, "5": 0.041372}, "model_id": "reviewiq-8f0ef24251ae5522", "inference_ms": 31.6}},
    {"step": 2, "tool": "analyze_review_dimensions", "status": "ok", "result": {"sentimiento_global": "negativo", "dimensiones_detectadas": ["atencion_cliente", "envio_logistica", "calidad_producto"]}},
    {"step": 3, "tool": "retrieve_response_playbook", "status": "ok", "result": {"severity_level": "critico", "cited_sections": ["SEC-SEV-CRITICO (...)", "SEC-DIM-ATENCION (...)", "SEC-DIM-ENVIO (...)", "SEC-DIM-CALIDAD (...)"]}}
  ],
  "tool_calls_count": 3,
  "max_tool_calls": 4,
  "errors": [],
  "final_status": "ok"
}
```

#### Extracto CASO-2 (`run-3d99a326ec17`)
```json
{
  "run_id": "run-3d99a326ec17",
  "route": "reputation_consult",
  "patterns_activated": [
    "Patrón 7 · Router y especialistas",
    "Patrón 1 · Tool use",
    "Patrón 4 · Prompt chaining"
  ],
  "tool_calls": [
    {"step": 1, "tool": "get_model_metrics", "status": "ok", "result": {"model_id": "reviewiq-8f0ef24251ae5522", "split": "test", "macro_f1": 0.5131, "accuracy": 0.5154, "mae_stars": 0.6128}}
  ],
  "tool_calls_count": 1,
  "max_tool_calls": 4,
  "errors": [],
  "final_status": "ok"
}
```

#### Extracto CASO-3 (`run-56f36e52da68`) y CASO-4 (`run-0e8e7f770f82`)
```json
{
  "caso_3": {"run_id": "run-56f36e52da68", "route": "need_more_info", "tool_calls_count": 0, "final_status": "need_more_info"},
  "caso_4": {"run_id": "run-0e8e7f770f82", "route": "out_of_scope", "tool_calls_count": 0, "final_status": "out_of_scope"}
}
```

#### Extracto CASO-5 (`run-a12fc254aa59`)
```json
{
  "run_id": "run-a12fc254aa59",
  "route": "review_diagnosis",
  "patterns_activated": ["Patrón 7 · Router y especialistas", "Patrón 1 · Tool use"],
  "tool_calls": [
    {
      "step": 1,
      "tool": "predict_review_stars",
      "status": "error",
      "error": "model_unavailable: Simulación de fallo: el modelo predictivo no está disponible o el paquete falló al cargarse."
    }
  ],
  "errors": [
    {
      "stage": "prediction_tool",
      "code": "model_unavailable",
      "message": "Simulación de fallo: el modelo predictivo no está disponible o el paquete falló al cargarse."
    }
  ],
  "final_status": "prediction_error"
}
```

---

## 5. Declaración de Uso de Asistentes de Inteligencia Artificial

En cumplimiento con la política de transparencia académica del curso:
1. **Asistente de desarrollo (Antigravity):** Se utilizó como apoyo en el diseño arquitectónico del módulo `backend/apps/agent/`, la integración del panel React (`AgentPage.tsx`), la escritura de pruebas automatizadas (`tests/test_agent.py`, `scripts/run_agent_cases.py`) y la redacción estructurada de documentación técnica. Todo el código fue revisado, ejecutado y verificado localmente en este entorno con pruebas reales (7/7 tests unitarios + 2/2 tests frontend + 5/5 casos en vivo).
2. **Modelo de lenguaje en ejecución (`nvidia/nemotron-3.5-lightning-30b-a3b` vía NVIDIA NIM):** Se utiliza únicamente para las decisiones agénticas del proyecto final (enrutamiento de intención, selección acotada de herramientas y redacción de la síntesis final). **La predicción de calificación de 1 a 5 estrellas nunca es generada por el LLM**: proviene siempre del clasificador clásico del primer parcial (`TF-IDF + LogisticRegression`, artefacto `reviewiq-8f0ef24251ae5522`).
