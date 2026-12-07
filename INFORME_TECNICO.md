# Informe Técnico — ReviewIQ-Agent (Proyecto Final: Agente de IA)

> **Proyecto:** ReviewIQ-Agent — Asistente Agéntico de Diagnóstico Comercial, Reputación y Google Play  
> **Repositorio individual:** `https://github.com/Gerstep360/ReviewIQ-Agent.git`  
> **Versión / commit base (1er Parcial `ReviewIQ`):** `d726b00` (`base-parcial-1`, *Merge pull request #1 from Gerstep360/kevin*)  
> **Stack base:** Python 3.11, Django 5.2 + Django REST Framework, scikit-learn (TF-IDF híbrido + Regresión Logística Ordinal), React 19 + TypeScript + Vite  
> **Motor LLM del agente:** NVIDIA NIM (`https://integrate.api.nvidia.com/v1`, router `nvidia/nemotron-3.5-bolt-e4b` y especialista/síntesis `nvidia/nemotron-3.5-lightning-30b-a3b` vía SDK oficial `openai`)

---

## 1. Definición del Caso de Uso

### Tarea concreta
**Diagnóstico automatizado de reseñas comerciales en español, análisis en vivo de aplicaciones de Google Play Store y auditoría operativa sobre el clasificador de ReviewIQ.**  
Cuando un usuario o analista interactúa con **ReviewIQ-Agent** en lenguaje natural (con memoria de contexto multi-turno y atajos `/` y `@`), el agente decide dinámicamente cómo proceder:
- Si recibe una **reseña concreta**, invoca el **clasificador real del dominio** (`model_service` — `OrdinalLogisticRegression` + TF-IDF híbrido Word (1,3) + Char_wb (3,5), artefacto `reviewiq-cf7664b1af02185f`), analiza las **5 dimensiones comerciales** (*Atención al Cliente, Envío/Logística, Calidad de Producto, Precio/Valor, Estabilidad/UX*), consulta el **playbook operativo** y redacta un diagnóstico ejecutivo con borrador de respuesta al cliente y acciones internas (**CU-21**).
- Si recibe una consulta sobre **rendimiento del modelo o catálogo registrado**, deriva a la ruta especialista `reputation_consult` (`get_model_metrics`, `get_entity_reputation`, `get_entity_reviews_from_catalog`), sin invocar innecesariamente el predictor de reseñas libres (**CU-22**, **CU-23**).
- Si solicita **buscar, analizar o guardar apps de Google Play Store**, deriva a la ruta especialista `playstore_ops` (`search_playstore_apps`, `fetch_and_analyze_playstore_reviews`), clasificando cada comentario real con el modelo predictivo de ReviewIQ y validando el formato de `package_id` (**CU-24**).
- Si solicita **inteligencia comercial agregada sobre el catálogo**, deriva a los cuatro especialistas deterministas respaldados por `backend/apps/reviewiq/intelligence/`: **comparación competitiva** (`competitor_comparison`, **CU-26**), **planes de mejora comercial priorizados** (`improvement_plan`, **CU-27**), **detección de problemas recurrentes con TF-IDF + clustering aglomerativo** (`recurring_issues`, **CU-28**) y **evolución temporal semanal/mensual sin interpolación** (`reputation_evolution`, **CU-29**).
- Si faltan datos obligatorios, existe ambigüedad de entidad o la solicitud está fuera de dominio, decide **pedir información adicional** (`need_more_info`) o **acotar su alcance** (`out_of_scope`) sin fabricar resultados.

### Consolidación de Casos de Uso (CU-21 a CU-29) y Equivalencia Histórica

Para mantener una arquitectura funcional rigurosa sin inflar casos de uso con flujos alternos o mecanismos transversales, el catálogo del agente se consolidó en **9 casos de uso funcionales (`CU-21` a `CU-29`)**:

| CU vigente | Título consolidado | Equivalencia histórica anterior | Ruta / Capa principal |
|---|---|---|---|
| **CU-21** | Diagnosticar reseña comercial y proponer respuesta | Antiguo CU-21 (+ flujos alternos de antiguos CU-26/27/28) | `review_diagnosis` |
| **CU-22** | Consultar métricas y rendimiento del clasificador ML | Antiguo CU-22 | `reputation_consult` (`get_model_metrics`) |
| **CU-23** | Consultar reputación y reseñas de entidades del catálogo | Antiguo CU-23 | `reputation_consult` (`get_entity_reputation`) |
| **CU-24** | Buscar, analizar y sincronizar aplicaciones de Google Play | Consolidación de antiguos CU-24 + CU-25 | `playstore_ops` |
| **CU-25** | Auditar ejecuciones, trazas y estado operativo del agente | Antiguo CU-31 (reubicado) | `GET /api/v1/agent/health/`, `/logs/` (`audit_service.py`) |
| **CU-26** | Comparar reputación entre competidores (2–4 entidades) | Nuevo (Inteligencia Comercial) | `competitor_comparison` (`comparison.py`) |
| **CU-27** | Generar planes de mejora comercial priorizados | Nuevo (Inteligencia Comercial) | `improvement_plan` (`improvement.py`) |
| **CU-28** | Detectar problemas recurrentes en reseñas negativas | Nuevo (Inteligencia Comercial) | `recurring_issues` (`recurring_issues.py`) |
| **CU-29** | Evaluar evolución temporal de reputación (semanal/mensual) | Nuevo (Inteligencia Comercial) | `reputation_evolution` (`evolution.py`) |

*Nota:* La clarificación (`need_more_info`), acotación (`out_of_scope`), manejo de fallo del predictor (`prediction_error` / HTTP 503), memoria conversacional de 8 turnos, comandos `/` y `@` y el entrenamiento del modelo ordinal se documentan como flujos alternos, requisitos no funcionales y decisiones de arquitectura (no como CUs separados), preservando todas sus pruebas y rutas intactas.

### Información de entrada
- `message` (`string`, obligatorio, 1–3.000 caracteres): solicitud en lenguaje natural enviada desde la interfaz web (`#/agente`) o vía `POST /api/v1/agent/run/`.
- `history` (`list[{role, content}]`, opcional, acotado a los últimos 8 turnos): memoria conversacional multi-turno enviada al router, al bucle de herramientas y a la síntesis final.

### Resultado verificable entregado al usuario
Objeto estructurado y renderizado en la vista **Agente IA** (`frontend/src/pages/AgentPage.tsx`) que incluye:
1. **Ruta y estado de ejecución** (`review_diagnosis`, `reputation_consult`, `playstore_ops`, `need_more_info`, `out_of_scope` o `prediction_error`).
2. **Resultado real del modelo predictivo** (cuando aplica): calificación de 1 a 5 estrellas, distribución real de 5 probabilidades que suman 1.0, latencia en milisegundos (`p50 = 3.88 ms`) e identificador `model_id` (`reviewiq-cf7664b1af02185f`).
3. **Dimensiones afectadas y secciones citadas del playbook** (`SEC-SEV-*`, `SEC-DIM-*`), **métricas reales congeladas** (`macro_f1 = 0.5449`, `accuracy = 0.5438`, `mae_stars = 0.5456`, acierto ±1★ = `92.70%`) o **resultados en vivo de Google Play Store**.
4. **Respuesta final natural y fundamentada** en los datos reales devueltos por las herramientas.
5. **Registro estructurado reproducible (Trace/Log)** visible en la UI (acordeón por mensaje + panel lateral **Actividad**) y persistido en `logs/agent_runs.jsonl` con `run_id`, decisión del router, herramientas ejecutadas, argumentos, resultados, límites (`tool_calls_count / max_tool_calls`) y errores.

---

## 2. Mejora del Modelo Predictivo (Clasificador Clásico ML)

Para superar las limitaciones del clasificador inicial del primer parcial (`LogisticRegression` multinomial con 50k unigramas/bigramas, lematización spaCy y eliminación de conectores de contraste como `pero` y `aunque`), se implementó una mejora 100% clásica en `scikit-learn` (sin utilizar LLMs para predecir estrellas) respetando estrictamente la separación `train` (197.572) / `validation` (5.000) / `test` (5.000, evaluado una sola vez):

- **Preprocesamiento léxico con preservación de contraste (`morphology="lexical"`, `remove_stopwords=False`):** conserva negaciones (`no`, `nunca`, `sin`, `jamás`) y conectores adversativos (`pero`, `aunque`, `muy`, `poco`) decisivos para reseñas mixtas de 2–4 estrellas, eliminando además la latencia de spaCy en inferencia.
- **TF-IDF Híbrido (`FeatureUnion`, 374.182 rasgos dispersos `float32`):** combina **Word n-grams `(1, 3)`** (`300k`, captura frases como *"no lo recomiendo"*, *"pero no funciona"*) con **Char_wb n-grams `(3, 5)`** (`200k`, robusto frente a faltas ortográficas, diminutivos/aumentativos y vocabulario de apps/juegos).
- **Regresión Logística Ordinal (`OrdinalLogisticRegression`, Frank & Hall 2001, `C=0.7`, `solver="saga"`):** entrena 4 clasificadores binarios de Regresión Logística para las fronteras acumulativas ordenadas $P(y \ge k)$ ($k \in \{1,2,3,4\}$), explotando el orden natural $1★ < 2★ < 3★ < 4★ < 5★$ y reconstruyendo probabilidades normalizadas.

### Comparativa verificada (`validation.jsonl` y `test.jsonl`, 5.000 filas c/u)

| Modelo | Split | Macro-F1 | Accuracy (5 clases) | MAE (estrellas) | Acierto ±1★ | Latencia p50 |
|---|---|---:|---:|---:|---:|---:|
| `MultinomialNB` (base 1er parcial) | `validation` | `0.5088` | `51.14%` | `0.6290` | — | — |
| `LogisticRegression` (campeón anterior, `reviewiq-8f0ef24251ae5522`) | `test` | `0.5131` | `51.54%` | `0.6128` | `89.96%` | ~31 ms |
| **`OrdinalLogisticRegression` + TF-IDF híbrido (`reviewiq-cf7664b1af02185f`)** | **`validation`** | **`0.5457`** | **`54.44%`** | **`0.5488`** | **`92.0%+`** | **`3.88 ms`** |
| **`OrdinalLogisticRegression` + TF-IDF híbrido (`reviewiq-cf7664b1af02185f`)** | **`test` (único)** | **`0.5449`** | **`54.38%`** | **`0.5456`** | **`92.70%`** | **`3.88 ms`** |

**Ganancia neta en `test.jsonl`:** **+3.18 puntos** en Macro-F1, **+2.84 puntos** en Accuracy, **-11.0%** en MAE (`-0.0672` estrellas), **92.70%** de acierto dentro de ±1 estrella y **~8× menor latencia** de inferencia (`p50 = 3.88 ms`, `p95 = 9.44 ms`).

---

## 3. Arquitectura y Diagrama de Flujo del Agente

El siguiente diagrama detalla el flujo completo de ejecución de `ReviewIQAgent` (`backend/apps/agent/orchestrator.py`) e identifica exactamente dónde actúa cada patrón de diseño agéntico:

```mermaid
flowchart TD
    U(["Solicitud del usuario (Web #/agente o POST /api/v1/agent/run/)"]) --> V["Validación estricta de entrada<br/>tipo, no vacío, <= 3000 chars, historial multi-turno"]

    V --> I

    subgraph P7["Patrón 7 · Router y especialistas (Llamada LLM #1)"]
        I["Enrutador LLM (JSON estructurado)<br/>Identifica intención, contexto y suficiencia"]
        I -->|"Faltan datos obligatorios"| NMI["Clarificación (need_more_info)<br/>Pide información adicional · 0 tools"]
        I -->|"Ajeno al dominio ReviewIQ"| OOS["Acotación (out_of_scope)<br/>Rechaza con cortesía · 0 tools"]
        I -->|"Reseña comercial concreta"| ESP1["Especialista 1: review_diagnosis<br/>Whitelist: predictor + dimensiones + playbook"]
        I -->|"Consulta de métricas / catálogo"| ESP2["Especialista 2: reputation_consult<br/>Whitelist: métricas + reputación + reseñas BD + playbook"]
        I -->|"Búsqueda / análisis Google Play"| ESP3["Especialista 3: playstore_ops<br/>Whitelist: Play Store search/fetch + catálogo + predictor"]
    end

    subgraph P1["Patrón 1 · Tool use acotado (máx. AGENT_MAX_TOOL_CALLS = 4)"]
        T1["predict_review_stars(text)<br/>Modelo ML real (OrdinalLogisticRegression)"]
        T2["analyze_review_dimensions(text, stars, probs)<br/>Motor léxico 5D (dimensions.py)"]
        T3["retrieve_response_playbook(stars, dims)<br/>Secciones SEC-SEV-* y SEC-DIM-*"]
        T4["get_model_metrics() / get_entity_reputation() / get_entity_reviews_from_catalog()"]
        T5["search_playstore_apps() / fetch_and_analyze_playstore_reviews()"]
        ERR["Captura controlada de fallo<br/>status=prediction_error · HTTP 503<br/>Registra error en trace.errors"]

        T1 -->|"Éxito (estrellas y probs reales)"| T2 --> T3
        T1 -->|"ModelUnavailable / Error"| ERR
    end

    ESP1 --> T1
    ESP2 --> T4
    ESP3 --> T5

    subgraph P4["Patrón 4 · Prompt chaining (Llamada LLM final)"]
        S["Síntesis final fundamentada<br/>Combina historial + salida del Router + resultados reales de Tools<br/>Redacta respuesta natural, diagnóstico y citas verificables"]
    end

    T3 -->|"Predicción + Dimensiones + Playbook"| S
    T4 -->|"Métricas reales / Semáforo / Comentarios"| S
    T5 -->|"Apps y reseñas clasificadas por ReviewIQ"| S

    S --> LOG["Registro estructurado (AgentTrace)<br/>Consola + logs/agent_runs.jsonl + Panel UI"]
    NMI --> LOG
    OOS --> LOG
    ERR --> LOG
```

---

## 4. Justificación de los Patrones Agénticos Elegidos

Se evaluaron los **nueve patrones estudiados en la asignatura** frente a los requisitos de determinismo, latencia, seguridad y auditabilidad de ReviewIQ, eligiendo e integrando **tres patrones complementarios dentro del mismo caso de uso** (`CU-21` y `CU-26..CU-29`), superando el mínimo de dos exigido:

### Evaluación comparativa de los 9 patrones estudiados

| Patrón estudiado | Comportamiento esperado | Decisión | Justificación en ReviewIQ-Agent |
|---|---|---|---|
| **1. Tool use** | Solicita herramientas con argumentos definidos y utiliza sus resultados. | **ELEGIDO** | Permite invocar con esquemas JSON estrictos el clasificador ML real (`predict_review_stars`), dimensiones 5D, playbook, Google Play y los 4 servicios deterministas de inteligencia comercial sin delegar nunca estrellas ni cálculos al LLM. |
| **2. Planning** | Propone un plan de acciones y verifica su orden y viabilidad antes de ejecutarlo. | No elegido | Las dependencias de ReviewIQ son canónicas y deterministas (`predict` → `dimensions` → `playbook`); una etapa de planeación libre agregaría latencia LLM sin mejorar la precisión. |
| **3. ReAct** | Alterna decisiones y acciones según los resultados observados. | No elegido | Un bucle ReAct abierto aumenta riesgo de llamadas redundantes; conviene un especialista con lista blanca estricta (`AGENT_MAX_TOOL_CALLS=4`) y salida temprana. |
| **4. Prompt chaining** | Encadena llamadas al modelo y usa la salida de una como entrada de la siguiente. | **ELEGIDO** | Separa el enrutamiento estructurado (`T=0.0`) de la síntesis comercial final (`T=0.2`), anclando toda respuesta a evidencia verificable y mitigando prompt-injection. |
| **5. Plan-and-Execute** | Separa la elaboración del plan de su ejecución y lo ajusta cuando corresponde. | No elegido | Orientado a tareas largas con replanificación dinámica; ReviewIQ resuelve cada consulta en 1–3 herramientas rápidas. |
| **6. CodeAct** | Expresa acciones mediante código y las ejecuta en un entorno aislado. | No elegido | Ejecutar código generado por LLM agrega riesgo de seguridad y sobrecarga de sandbox cuando los servicios de TF-IDF, clustering y agregación ya están probados en Python. |
| **7. Router y especialistas** | Dirige la solicitud hacia un flujo especializado según su intención. | **ELEGIDO** | Coexisten 9 intenciones distintas (diagnóstico, métricas ML, catálogo, Play Store, 4 rutas de inteligencia comercial, clarificación y fuera de alcance); evita invocar herramientas innecesarias (`0 tools` en incompletas/fuera de alcance) y aplica mínimo privilegio. |
| **8. Paralelización** | Ejecuta tareas independientes de forma concurrente y combina sus resultados. | No elegido | En `CU-21` las herramientas dependen secuencialmente entre sí, y en `CU-26..CU-29` el servicio de cohorte agrega todo en `<50 ms` de forma determinista. |
| **9. Human in the loop** | Pausa una acción para que una persona la apruebe, corrija o rechace. | No elegido | ReviewIQ-Agent no ejecuta acciones comerciales destructivas automáticamente (entrega borradores y planes editables); ante ambigüedad solicita aclaración (`need_more_info`). |

### Dónde interviene cada patrón elegido dentro del código

| Patrón | Ubicación en el código | Dónde y cómo interviene |
|---|---|---|
| **Patrón 7 · Router y especialistas** | `orchestrator.py` (`_route_request`, `ROUTER_SYSTEM_PROMPT`, `ROUTE_ALLOWED_TOOLS`) | **Paso 1 (Llamada LLM #1, `T=0.0`):** clasifica la intención en una de las 9 rutas, extrae entidades/fechas/granularidad y asigna la lista blanca de herramientas permitidas. Queda registrado en `trace.patterns_activated` y `trace.route`. |
| **Patrón 1 · Tool use** | `orchestrator.py` (`_run_tool_loop`) y `tools.py` (12 `TOOL_SCHEMAS`, `execute_tool`) | **Paso 2 (Llamada LLM #2):** valida whitelist, argumentos y tope `AGENT_MAX_TOOL_CALLS=4`; ejecuta el predictor real (`predict_review_stars`), dimensiones, playbook, catálogo, Play Store o los 4 servicios deterministas en `intelligence/`. Queda registrado en `trace.tool_calls`. |
| **Patrón 4 · Prompt chaining** | `orchestrator.py` (`_synthesize_response`, `SYNTHESIS_PROMPTS`) | **Paso 3 (Llamada LLM final):** encadena la decisión del Router, el historial de hasta 8 turnos y la evidencia real (`prediction` / `analytics`) como entrada de la síntesis final verificable con citas `SEC-*` y advertencias muestrales. |

### Límites, validaciones y registro implementados
- **Validación de entradas y argumentos:** `AgentRunRequestSerializer` y `_validate_inputs()` rechazan mensajes vacíos, tipos inválidos, caracteres nulos y textos mayores a 3.000 caracteres. Además, `execute_tool()` valida la whitelist por ruta y cada argumento antes de invocar cualquier herramienta.
- **Límite de llamadas a herramientas:** `AGENT_MAX_TOOL_CALLS` (valor por defecto `4`) controla el máximo de ejecuciones por solicitud y registra `max_tool_calls_reached` si el LLM intenta excederlo.
- **Manejo de fallos:** Ante errores del predictor (`ModelUnavailable`, `ModelBusy`) o del proveedor LLM (`LLMUnavailableError`), el agente no inventa resultados, registra el error con código en `trace.errors` y responde de forma clara al usuario (HTTP `503` con el cuerpo estructurado).
- **Logging reproducible:** Cada ejecución genera un `run_id`, emite una línea estructurada en el logger `reviewiq.agent`, guarda el JSON completo en `logs/agent_runs.jsonl` y lo expone tanto en `GET /api/v1/agent/logs/` como en el panel **Actividad** de la interfaz web.

---

## 5. Pruebas y Evidencias Reproducibles (5 Casos Obligatorios + 5 de Inteligencia Comercial)

En cumplimiento estricto con la sección 5 del enunciado (*"Cada estudiante documentará al menos cinco casos reproducibles. Cada caso incluirá entrada, resultado esperado, resultado observado y registro de ejecución"*), todas las pruebas fueron ejecutadas localmente contra **NVIDIA NIM** y el **clasificador real del primer parcial (`reviewiq-cf7664b1af02185f`)** mediante:

```powershell
.\venv\Scripts\python.exe manage.py test tests -v 2
.\venv\Scripts\python.exe scripts/run_agent_cases.py
.\venv\Scripts\python.exe scripts/run_agent_intelligence_cases.py
cd frontend; npx vitest run; npm run build
```

**Resumen de cobertura verificada (85 / 85 PASS, 0 fallos):**
- **Backend Django / ML / NLP / API / Agente / Inteligencia:** `62 / 62 PASS` (`manage.py test tests`)
- **Frontend React / Vitest + Build de producción (`tsc -b && vite build`):** `13 / 13 PASS`
- **5 Casos Obligatorios en Vivo (`reports/agent_test_evidence.json`):** `5 / 5 PASS`
- **5 Casos de Inteligencia Comercial y Desambiguación en Vivo (`reports/agent_intelligence_evidence.json`):** `5 / 5 PASS`

### 5.1. Los 5 Casos Reproducibles Obligatorios (CASO-1 a CASO-5)

#### CASO-1 — Solicitud válida que utiliza el modelo del primer parcial (`run-63a5cfee4a54`)
- **Escenario cubierto:** Solicitud válida que utiliza el modelo del primer parcial.
- **Entrada:** `Analiza esta reseña de Google Play de una app de delivery y propón la respuesta del desarrollador: "La app se traba al pagar, el pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."`
- **Resultado esperado:** El Router deriva a `review_diagnosis`, ejecuta `predict_review_stars` real (1–2★ con probabilidades reales y `model_id`), `analyze_review_dimensions` y `retrieve_response_playbook` (`SEC-SEV-CRITICO`), y encadena la síntesis final redactando diagnóstico ML, protocolo citado y respuesta pública para Google Play Console.
- **Resultado observado:** **PASS** · `status=ok`, `route=review_diagnosis`, patrones `Patrón 7 · Router y especialistas`, `Patrón 1 · Tool use`, `Patrón 4 · Prompt chaining`; predicción real **1★** (`p=0.519438`, `inference_ms=9.43 ms`, `model_id=reviewiq-cf7664b1af02185f`); dimensiones `atencion_cliente`, `envio_logistica`, `calidad_producto`, `ux_bugs` (`-0.7628`); cita `SEC-SEV-CRITICO` y las 4 secciones de dimensión; entrega respuesta pública directa para desarrollador en Google Play (sin formato de correo).
- **Registro de ejecución (`logs/agent_runs.jsonl` & `reports/agent_test_evidence.json`):**
```json
{
  "run_id": "run-63a5cfee4a54",
  "timestamp_utc": "2026-12-07T15:06:01.278313+00:00",
  "route": "review_diagnosis",
  "patterns_activated": ["Patrón 7 · Router y especialistas", "Patrón 1 · Tool use", "Patrón 4 · Prompt chaining"],
  "tool_calls": [
    {"step": 1, "tool": "predict_review_stars", "status": "ok", "duration_ms": 3019.22, "result": {"stars": 1, "probabilities": {"1": 0.519438, "2": 0.24341, "3": 0.076699, "4": 0.079796, "5": 0.080657}, "model_id": "reviewiq-cf7664b1af02185f", "inference_ms": 9.43}},
    {"step": 2, "tool": "analyze_review_dimensions", "status": "ok", "duration_ms": 1.59, "result": {"sentimiento_global": "negativo", "dimensiones_detectadas": ["atencion_cliente", "envio_logistica", "calidad_producto", "ux_bugs"]}},
    {"step": 3, "tool": "retrieve_response_playbook", "status": "ok", "duration_ms": 0.02, "result": {"severity_level": "critico", "cited_sections": ["SEC-SEV-CRITICO", "SEC-DIM-ATENCION", "SEC-DIM-ENVIO", "SEC-DIM-CALIDAD", "SEC-DIM-UX"]}}
  ],
  "tool_calls_count": 3,
  "max_tool_calls": 4,
  "errors": [],
  "final_status": "ok",
  "total_ms": 18767.2
}
```

#### CASO-2 — Solicitud válida que activa una ruta distinta o evidencia el efecto de otro patrón (`run-8d935d57cb0b`)
- **Escenario cubierto:** Solicitud válida que activa una ruta distinta o evidencia el efecto de otro patrón.
- **Entrada:** `¿Qué métricas reales alcanza el clasificador de ReviewIQ en el conjunto de test y cómo se compara LogisticRegression frente a MultinomialNB?`
- **Resultado esperado:** El Router activa la ruta alternativa `reputation_consult` (sin invocar `predict_review_stars`), ejecuta `get_model_metrics` y encadena la síntesis final (Patrón 4) reportando cifras reales verificables.
- **Resultado observado:** **PASS** · `status=ok`, `route=reputation_consult`, `prediction=null`, `tools=[('get_model_metrics','ok')]` (1/4), reporta `OrdinalLogisticRegression` en `test` (`macro_f1=0.5449`, `accuracy=0.5438`, `mae_stars=0.5456`) y comparativa contra `LogisticRegression` (`0.5150`) y `MultinomialNB` (`0.5088`).
- **Registro de ejecución (`logs/agent_runs.jsonl` & `reports/agent_test_evidence.json`):**
```json
{
  "run_id": "run-8d935d57cb0b",
  "timestamp_utc": "2026-12-07T15:06:20.047269+00:00",
  "route": "reputation_consult",
  "patterns_activated": ["Patrón 7 · Router y especialistas", "Patrón 1 · Tool use", "Patrón 4 · Prompt chaining"],
  "tool_calls": [
    {"step": 1, "tool": "get_model_metrics", "arguments": {}, "status": "ok", "duration_ms": 0.04, "result": {"model_id": "reviewiq-cf7664b1af02185f", "classifier": "OrdinalLogisticRegression", "split": "test", "macro_f1": 0.5449, "accuracy": 0.5438, "mae_stars": 0.5456}}
  ],
  "tool_calls_count": 1,
  "max_tool_calls": 4,
  "errors": [],
  "final_status": "ok",
  "total_ms": 7755.95
}
```

#### CASO-3 — Solicitud incompleta que exige pedir información adicional (`run-ebd5c0cd1e60`)
- **Escenario cubierto:** Solicitud incompleta que exige pedir información adicional.
- **Entrada:** `Por favor clasifica la reseña de Google Play de mi app y redacta una respuesta del desarrollador.`
- **Resultado esperado:** El Router detecta que falta el texto real de la reseña, elige `need_more_info`, no invoca ninguna herramienta (`0/4`) y solicita la información faltante en lenguaje natural (sin exponer rutas internas).
- **Resultado observado:** **PASS** · `status=need_more_info`, `route=need_more_info`, `tools=0/4`, `errors=[]`. Respuesta entregada: *"Para poder clasificar la reseña y redactar una respuesta, por favor proporcióneme el texto exacto de la reseña y el nombre de su aplicación."*
- **Registro de ejecución (`logs/agent_runs.jsonl` & `reports/agent_test_evidence.json`):**
```json
{
  "run_id": "run-ebd5c0cd1e60",
  "timestamp_utc": "2026-12-07T15:06:27.804621+00:00",
  "route": "need_more_info",
  "patterns_activated": ["Patrón 7 · Router y especialistas"],
  "llm_calls": [{"step": "router", "model": "nvidia/nemotron-3.5-bolt-e4b", "duration_ms": 2412.46, "summary": "route=need_more_info"}],
  "tool_calls": [],
  "tool_calls_count": 0,
  "max_tool_calls": 4,
  "errors": [],
  "final_status": "need_more_info",
  "total_ms": 2414.45
}
```

#### CASO-4 — Solicitud fuera del alcance definido para el agente (`run-86bdc9dabb0e`)
- **Escenario cubierto:** Solicitud fuera del alcance definido para el agente.
- **Entrada:** `¿Puedes darme una receta paso a paso para preparar pasta carbonara?`
- **Resultado esperado:** El Router identifica que el tema está fuera del dominio de ReviewIQ, elige `out_of_scope`, no ejecuta ninguna herramienta (`0/4`) y responde acotando su alcance.
- **Resultado observado:** **PASS** · `status=out_of_scope`, `route=out_of_scope`, `tools=0/4`, `errors=[]`. Respuesta entregada: *"Mi dominio es exclusivamente el análisis de reseñas de aplicaciones de Google Play Store e inteligencia de reputación de apps en español. No puedo proporcionar recetas de cocina."*
- **Registro de ejecución (`logs/agent_runs.jsonl` & `reports/agent_test_evidence.json`):**
```json
{
  "run_id": "run-86bdc9dabb0e",
  "timestamp_utc": "2026-12-07T15:06:30.219812+00:00",
  "route": "out_of_scope",
  "patterns_activated": ["Patrón 7 · Router y especialistas"],
  "llm_calls": [{"step": "router", "model": "nvidia/nemotron-3.5-bolt-e4b", "duration_ms": 2470.63, "summary": "route=out_of_scope"}],
  "tool_calls": [],
  "tool_calls_count": 0,
  "max_tool_calls": 4,
  "errors": [],
  "final_status": "out_of_scope",
  "total_ms": 2471.7
}
```

#### CASO-5 — Fallo del servicio de predicción con respuesta clara para el usuario (`run-caaff8b6ad24`)
- **Escenario cubierto:** Fallo del servicio de predicción con una respuesta clara para el usuario.
- **Entrada:** `Analiza esta reseña: "La aplicación se cierra sola cada vez que intento pagar mi factura."` *(con caída controlada de `model_service` vía `SimulatedDownPredictorService`)*
- **Resultado esperado:** El Router deriva a `review_diagnosis`, intenta invocar `predict_review_stars`, captura `ModelUnavailable`, registra el fallo en `trace.errors` (`model_unavailable`) y entrega una respuesta clara al usuario (HTTP `503`) sin inventar estrellas.
- **Resultado observado:** **PASS** · `status=prediction_error`, `route=review_diagnosis`, `prediction=null`, `tools=[('predict_review_stars','error')]` (`1/4`), `errors=['model_unavailable']`. Respuesta entregada: *"El servicio de predicción de ReviewIQ no está disponible en este momento, por lo que no puedo emitir una clasificación verificable de estrellas ni fabricar un resultado estimado..."*
- **Registro de ejecución (`logs/agent_runs.jsonl` & `reports/agent_test_evidence.json`):**
```json
{
  "run_id": "run-caaff8b6ad24",
  "timestamp_utc": "2026-12-07T15:06:32.692659+00:00",
  "route": "review_diagnosis",
  "patterns_activated": ["Patrón 7 · Router y especialistas", "Patrón 1 · Tool use"],
  "tool_calls": [
    {"step": 1, "tool": "predict_review_stars", "arguments": {"text": "La aplicación se cierra sola cada vez que intento pagar mi factura."}, "status": "error", "duration_ms": 0.05, "error": "model_unavailable: Simulación de fallo: el modelo predictivo no está disponible o el paquete falló al cargarse."}
  ],
  "errors": [
    {"stage": "prediction_tool", "code": "model_unavailable", "message": "Simulación de fallo: el modelo predictivo no está disponible o el paquete falló al cargarse."}
  ],
  "final_status": "prediction_error",
  "total_ms": 4685.3
}
```

### 5.2. Evidencias Adicionales en Vivo de Inteligencia Comercial (CU-26..CU-29, `reports/agent_intelligence_evidence.json`)

Ejecutado mediante `scripts/run_agent_intelligence_cases.py` contra NVIDIA NIM y el catálogo Django con el modelo `reviewiq-cf7664b1af02185f` (**5/5 PASS**):

| Caso | CU | Run ID | Ruta / Kind | Herramienta ejecutada | Resultado observado | Estado |
|---|---|---|---|---|---|---|
| **INT-CP-01** | CU-26 | `run-7c0b9e2abea1` | `competitor_comparison` / `comparison` | `compare_entity_reputation` | `n_used=30`, `sample_hash=5ccf11473d...`, compara DemoDelivery Norte vs Sur con advertencia de muestra parcial y sin fabricar dimensiones vacías (`10528.15 ms`). | **PASS** |
| **INT-CP-02** | CU-28 | `run-f8a9a28dc2e0` | `recurring_issues` / `recurring_issues` | `detect_recurring_issues` | `n_used=20`, `sample_hash=9db643bcfc...`, agrupa 4 quejas recurrentes en `Estabilidad y UX/Bugs` (`app, cierra, pagar, tarjeta`, 50% de negativas) y reporta 4 sin agrupar (`11083.47 ms`). | **PASS** |
| **INT-CP-03** | CU-27 | `run-fcd1fda36cbc` | `improvement_plan` / `improvement_plan` | `build_improvement_evidence` | `n_used=20`, mismo `sample_hash=9db643bcfc...`, genera prioridades con `priority_score`, citas `SEC-*`, línea base y meta propuesta no garantizada (`11785.74 ms`). | **PASS** |
| **INT-CP-04** | CU-29 | `run-252f7b44db5b` | `reputation_evolution` / `evolution` | `get_reputation_evolution` | `n_used=20`, mismo `sample_hash=9db643bcfc...`, serie mensual 2026-02..2026-04 con `2026-03` explícitamente `null` sin interpolación (`7002.27 ms`). | **PASS** |
| **INT-CP-05** | Desambiguación | `run-780ff94b10ac` | `recurring_issues` (`need_more_info`) | `detect_recurring_issues` | Ante consulta ambigua `'DemoDelivery'`, responde `status=need_more_info` listando opciones (`DemoDelivery Sur`, `DemoDelivery Norte`) sin elegir silenciosamente (`2965.54 ms`). | **PASS** |

---

## 6. Declaración de Uso de Asistentes de Inteligencia Artificial

En cumplimiento con la política de transparencia académica del curso:
1. **Asistente de desarrollo (Antigravity):** Se utilizó como apoyo en el diseño arquitectónico del módulo `backend/apps/agent/` (incluyendo streaming SSE en `/api/v1/agent/run/stream/`), la capa de inteligencia comercial `backend/apps/reviewiq/intelligence/`, la mejora del clasificador ordinal (`OrdinalLogisticRegression` + TF-IDF híbrido en `ml/`), la integración de la interfaz React estilo ChatGPT (`AgentPage.tsx` y `components/intelligence/`), la escritura de pruebas automatizadas y la documentación técnica. Todo el código fue revisado, entrenado, ejecutado y verificado localmente con resultados reales (**62/62** pruebas backend Django/ML/API/NLP/Agente/Inteligencia + **13/13** pruebas frontend Vitest + **5/5** casos obligatorios en vivo + **5/5** casos de inteligencia comercial en vivo).
2. **Modelo de lenguaje en ejecución (NVIDIA NIM: `nvidia/nemotron-3.5-bolt-e4b` y `nvidia/nemotron-3.5-lightning-30b-a3b`):** Se utiliza únicamente para decisiones agénticas (enrutamiento de intención, invocación acotada de herramientas y redacción de la síntesis final). **La predicción de calificación de 1 a 5 estrellas nunca es generada por el LLM**: proviene siempre del clasificador clásico de ReviewIQ (`OrdinalLogisticRegression` + TF-IDF híbrido, artefacto `reviewiq-cf7664b1af02185f`).
