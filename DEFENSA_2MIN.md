# Guion de Defensa Individual — ReviewIQ-Agent (Máximo 2 minutos)

> **Regla estricta:** Toda la exposición + preguntas del docente debe completarse en **≤ 2 minutos (120 s)**.  
> **Preparación previa (antes de pasar al frente):**
> 1. Tener levantados backend (`127.0.0.1:8000`) y frontend (`http://127.0.0.1:5173/#/agente`) con `python run.py --all`.
> 2. Verificar que la barra superior de **Agente IA** muestre punto verde: `Agente operativo`.
> 3. Tener abierto en otra pestaña `INFORME_TECNICO.md` (con el diagrama Mermaid) o `reports/agent_test_evidence.json` por si el docente pide ver trazas.

---

## Cronograma estricto (85 segundos de demo + 35 segundos para preguntas)

### 0:00 – 0:20 · Problema y caso de uso (20 s)
- **Qué decir:**
  > «Construí **ReviewIQ-Agent** sobre nuestro repositorio del primer parcial (`d726b00`). El agente recibe reseñas comerciales, consultas de métricas o búsquedas de apps en Google Play y entrega un diagnóstico verificable: predice estrellas de 1 a 5 usando **nuestro clasificador ML clásico mejorado (`OrdinalLogisticRegression` + TF-IDF híbrido, `92.7%` de acierto a ±1★, `3.88 ms`)**, detecta 5 dimensiones comerciales y redacta una respuesta basada en un playbook operativo.»

### 0:20 – 0:55 · Demostración en vivo — Caso 1 y Patrones Agénticos (35 s)
- **Acción en pantalla:** En `#/agente`, hacer clic en **«Caso 1 · Diagnóstico ML»** (también puedes mostrar `/` o `@` brevemente si queda tiempo).
- **Mientras responde, explicar los 3 patrones señalando la UI:**
  1. **Patrón 7 (Router y especialistas):** «Una primera llamada a NVIDIA NIM clasifica la intención con memoria de contexto en 5 rutas (`review_diagnosis`, `reputation_consult`, `playstore_ops`, `need_more_info`, `out_of_scope`) y aísla qué herramientas puede ver cada especialista.»
  2. **Patrón 1 (Tool use acotado):** «El especialista llama a `predict_review_stars` —el modelo real de ReviewIQ, nunca simulado—, luego `analyze_review_dimensions` y `retrieve_response_playbook`, con límite estricto de 4 herramientas y validación de argumentos.»
  3. **Patrón 4 (Prompt chaining):** «La salida del router y los resultados reales de las herramientas alimentan la llamada final de síntesis que redacta el diagnóstico, el borrador al cliente y cita las secciones `SEC-SEV-CRITICO` y `SEC-DIM-*`.»
- **Cuando aparezca el resultado:** Señalar **1/5 estrellas**, las 5 barras de probabilidad reales (`model_id: reviewiq-cf7664b1af02185f`) y abrir **«Traza run-...»** o el botón **Actividad** mostrando `3/4 tools` y `0 errores`.

### 0:55 – 1:25 · Ruta alternativa + Guardrails (30 s)
- **Acción en pantalla:** Hacer clic en **«Caso 3 · Incompleta»** o **«Caso 4 · Fuera de alcance»** (~1.8 s) para mostrar la decisión dinámica inmediata con **0 herramientas ejecutadas**.
- **Qué decir:**
  > «Si faltan datos o la consulta está fuera de dominio, el router responde directamente sin gastar herramientas. Si preguntan por métricas reales (Caso 2), activa `reputation_consult` con `get_model_metrics`. Y ante una caída del servicio predictivo (Caso 5), captura `ModelUnavailable`, lo registra en `logs/agent_runs.jsonl` y avisa claramente al usuario sin inventar estrellas.»

### 1:25 – 2:00 · Margen para preguntas del docente (35 s)

---

## Respuestas rápidas a preguntas frecuentes del docente

1. **¿El LLM predice las estrellas?**  
   *No.* Las estrellas y las 5 probabilidades vienen siempre de `model_service.inference()` (`ml/artifacts/full/pipeline.joblib`, `reviewiq-cf7664b1af02185f`, `OrdinalLogisticRegression`), expuesto como `predict_review_stars` en `backend/apps/agent/tools.py`.
2. **¿Cómo mejoraste la precisión del modelo predictivo?**  
   Pasamos de `LogisticRegression` multinomial con 50k unigramas/bigramas (`51.54%` acc, `0.6128` MAE) a **Regresión Logística Ordinal (Frank & Hall)** con **TF-IDF híbrido Word (1,3) + Char_wb (3,5)** (`374k` rasgos) conservando conectores de contraste (`pero`, `aunque`), subiendo en `test.jsonl` a **`54.38%` accuracy**, **`0.5449` Macro-F1**, **`0.5456` MAE** y **`92.70%` a ±1★** en `3.88 ms`.
3. **¿Cómo evitas bucles infinitos o llamadas indebidas?**  
   Cada ruta tiene una whitelist explícita (`ROUTE_ALLOWED_TOOLS`), todos los argumentos se validan antes de ejecutar (`execute_tool`), y existe un tope estricto `AGENT_MAX_TOOL_CALLS=4` verificado en `tests/test_agent.py`.
4. **¿Dónde se evidencia el fallo del predictor (Caso 5)?**  
   En `tests/test_agent.py` y `scripts/run_agent_cases.py`, que simula `ModelUnavailable`, registra `errors: [{"code": "model_unavailable"}]` en `reports/agent_test_evidence.json` y devuelve HTTP `503` con respuesta clara al usuario.
