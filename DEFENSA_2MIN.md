# Guion de Defensa Individual — ReviewIQ-Agent (Máximo 2 minutos)

> **Regla estricta:** Toda la exposición + preguntas del docente debe completarse en **≤ 2 minutos (120 s)**.  
> **Preparación previa (antes de pasar al frente):**
> 1. Tener levantados backend (`127.0.0.1:8000`) y frontend (`http://127.0.0.1:5173/#/agente`) con `python run.py --all`.
> 2. Verificar que la barra superior de **Agente IA** muestre punto verde: `Agente operativo`.
> 3. Tener abierta en otra pestaña el archivo `INFORME_TECNICO.md` (con el diagrama Mermaid) o `reports/agent_test_evidence.json` por si el docente pregunta por logs.

---

## Cronograma estricto (90 segundos de demo + 30 segundos para preguntas)

### 0:00 – 0:20 · Problema y caso de uso (20 s)
- **Qué decir:**
  > «Construí **ReviewIQ-Agent** sobre nuestra aplicación del primer parcial. El agente recibe una solicitud de un analista comercial —una reseña de cliente o una consulta sobre el modelo— y entrega un diagnóstico verificable: predice estrellas de 1 a 5 usando **el clasificador real del primer parcial (`TF-IDF + LogisticRegression`)**, detecta dimensiones comerciales afectadas y redacta una respuesta basada en un playbook operativo.»

### 0:20 – 0:55 · Demostración en vivo — Caso 1 y Patrones Agénticos (35 s)
- **Acción en pantalla:** En `#/agente`, hacer clic en el botón rápido **«Caso 1 · Reseña crítica (ML + Playbook)»**.
- **Mientras responde (~10–15 s), explicar los 3 patrones señalando la UI:**
  1. **Patrón 7 (Router y especialistas):** «Una primera llamada a `nvidia/nemotron-3.5-lightning-30b-a3b` clasifica la intención en 4 rutas (`review_diagnosis`, `reputation_consult`, `need_more_info`, `out_of_scope`) y aísla qué herramientas puede usar cada especialista.»
  2. **Patrón 1 (Tool use acotado):** «El especialista invoca primero `predict_review_stars` —nuestro modelo real del primer parcial, nunca simulado—, luego `analyze_review_dimensions` y `retrieve_response_playbook`, con un límite estricto de 4 llamadas y validación de argumentos.»
  3. **Patrón 4 (Prompt chaining):** «La salida del router y los resultados reales de las herramientas entran a una llamada final de síntesis que redacta el diagnóstico, el borrador de respuesta y cita las secciones `SEC-SEV-CRITICO` y `SEC-DIM-*`.»
- **Cuando aparezca el resultado:** Señalar **1/5 estrellas**, las 5 barras de probabilidad reales (`model_id: reviewiq-8f0ef24251ae5522`) y abrir brevemente el acordeón **«Registro de ejecución»** mostrando `run_id`, `3/4 herramientas` y `0 errores`.

### 0:55 – 1:25 · Ruta alternativa + Guardrails (30 s)
- **Acción en pantalla:** Hacer clic en **«Caso 3 · Solicitud incompleta»** (tarda ~1.7 s) o **«Caso 4 · Fuera de alcance»** (~2–3 s) para mostrar la decisión dinámica inmediata con **0 herramientas ejecutadas**.
- **Qué decir:**
  > «Si faltan datos o la consulta está fuera de dominio, el router responde directamente sin gastar llamadas a herramientas. Si el usuario pregunta por métricas del modelo (Caso 2), activa la ruta especialista `reputation_consult` con `get_model_metrics`. Y ante una caída del servicio de predicción (Caso 5), captura `ModelUnavailable`, lo registra en `logs/agent_runs.jsonl` y avisa claramente al usuario sin inventar estrellas.»

### 1:25 – 2:00 · Margen para preguntas del docente (35 s)

---

## Respuestas rápidas a preguntas frecuentes del docente

1. **¿El LLM predice las estrellas?**  
   *No.* Las estrellas y las 5 probabilidades vienen siempre de `model_service.inference()` (`ml/artifacts/full/pipeline.joblib`, `reviewiq-8f0ef24251ae5522`), expuesto como la herramienta `predict_review_stars` en `backend/apps/agent/tools.py`.
2. **¿Cómo evitas bucles infinitos o llamadas indebidas?**  
   Cada ruta tiene una whitelist explícita (`ROUTE_ALLOWED_TOOLS`), todos los argumentos se validan antes de ejecutar (`execute_tool`), y existe un contador estricto `AGENT_MAX_TOOL_CALLS=4` verificado en `tests/test_agent.py`.
3. **¿Dónde se evidencia el fallo del predictor (Caso 5)?**  
   En `tests/test_agent.py` (`test_case5_prediction_service_failure_logged_and_handled`) y en `scripts/run_agent_cases.py`, que simula `ModelUnavailable`, registra `errors: [{"code": "model_unavailable"}]` en `reports/agent_test_evidence.json` y devuelve HTTP `503` con mensaje amigable en la UI.
4. **¿Por qué elegir Router + Tool Use + Prompt Chaining?**  
   Porque separa decisiones de bajo coste (pedir datos / rechazar fuera de dominio) de flujos especializados, garantiza ground-truth real del modelo del primer parcial y fuerza que la redacción final esté 100% fundamentada en la evidencia de las herramientas.
