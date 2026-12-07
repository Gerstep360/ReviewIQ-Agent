# ReviewIQ / ReviewIQ-Agent

## Proyecto Final — Agente de IA (`ReviewIQ-Agent`)

- **Versión / commit base del primer parcial (`ReviewIQ`):** `d726b00` (tag `base-parcial-1`, *Merge pull request #1 from Gerstep360/kevin*).
- **Repositorio individual:** `https://github.com/Gerstep360/ReviewIQ-Agent.git`.

**ReviewIQ-Agent** integra un agente de inteligencia artificial directamente dentro de la aplicación web de **ReviewIQ** (Django/DRF + React/TypeScript + scikit-learn). El agente cuenta con **memoria de contexto multi-turno**, comandos rápidos con `/` y menciones explícitas a herramientas con `@`, análisis en vivo de Google Play Store y diagnóstico de reseñas comerciales aprovechando como herramienta real el **clasificador ML clásico mejorado** (`OrdinalLogisticRegression` + TF-IDF híbrido Word (1,3) + Char_wb (3,5), modelo `reviewiq-cf7664b1af02185f`: **Macro-F1 `0.5449`**, **Accuracy `54.38%`**, **MAE `0.5456★`**, **acierto ±1★ `92.70%`**, latencia p50 `3.88 ms` en `test.jsonl`).

### Patrones agénticos implementados, flujo y justificación

```mermaid
flowchart LR
    U["Usuario (#/agente · SSE)"] --> R["Patrón 7 · Router y especialistas<br/>(nemotron-3.5-bolt-e4b · T=0.0)"]
    R -->|need_more_info / out_of_scope| D["Respuesta directa (0 tools)"]
    R -->|Ruta especialista autorizada| T["Patrón 1 · Tool use (máx. 4 tools)<br/>ML 1er Parcial · Play Store · Intelligence"]
    T -->|ModelUnavailable| E["HTTP 503 · prediction_error<br/>+ traza en agent_runs.jsonl"]
    T -->|Evidencia verificada| C["Patrón 4 · Prompt chaining<br/>(nemotron-3.5-lightning-30b-a3b)"]
    C --> OUT["Respuesta + Tarjeta ML/Analítica + Traza"]
```

En **ReviewIQ-Agent** se evaluaron los nueve patrones estudiados y se integraron **tres patrones complementarios dentro del mismo flujo de ejecución**:

| Patrón elegido | Dónde interviene | Justificación técnica frente a alternativas |
|---|---|---|
| **Patrón 7 · Router y especialistas** | `orchestrator.py` (`_route_request`, `ROUTE_ALLOWED_TOOLS`) | Separa 9 intenciones distintas (incluyendo consultas naturales de apps en Play Store), evita gastar herramientas en peticiones incompletas o fuera de alcance (`0 tools`) y aplica mínimo privilegio por especialista. |
| **Patrón 1 · Tool use** | `orchestrator.py` (`_run_tool_loop`) y `tools.py` (12 tools) | Garantiza que las estrellas 1–5★, métricas, búsquedas en Play Store y cálculos de inteligencia comercial provengan de código determinista y del clasificador clásico real, nunca inventados por el LLM (descarta *CodeAct* por seguridad y *ReAct* abierto por latencia/costo). |
| **Patrón 4 · Prompt chaining** | `orchestrator.py` (`_synthesize_response`, `SYNTHESIS_PROMPTS`) | Encadena la salida estructurada del Router, el historial (máx. 8 turnos) y la evidencia real de las herramientas hacia la síntesis final, mitigando *prompt-injection* y asegurando citas `SEC-*`. |

### Casos de uso consolidados del agente (CU-21 a CU-29)

| CU | Nombre | Ruta del agente | Herramienta(s) principal(es) |
|---|---|---|---|
| **CU-21** | Diagnosticar reseña comercial y proponer respuesta | `review_diagnosis` | `predict_review_stars`, `analyze_review_dimensions`, `retrieve_response_playbook` |
| **CU-22** | Consultar métricas y rendimiento del clasificador ML | `reputation_consult` | `get_model_metrics` |
| **CU-23** | Consultar reputación y reseñas de entidades del catálogo | `reputation_consult` | `get_entity_reputation`, `get_entity_reviews_from_catalog` |
| **CU-24** | Buscar, analizar y sincronizar aplicaciones de Google Play | `playstore_ops` | `search_playstore_apps`, `fetch_and_analyze_playstore_reviews` |
| **CU-25** | Auditar ejecuciones, trazas y estado operativo del agente | REST `/health/`, `/logs/` | `audit_service.query_agent_logs()` (con redacción y filtros) |
| **CU-26** | Comparar reputación entre competidores (2–4 entidades) | `competitor_comparison` | `compare_entity_reputation` (`/comparar`) |
| **CU-27** | Generar planes de mejora comercial priorizados | `improvement_plan` | `build_improvement_evidence` (`/mejoras`) |
| **CU-28** | Detectar problemas recurrentes en reseñas negativas | `recurring_issues` | `detect_recurring_issues` (`/problemas`) |
| **CU-29** | Evaluar evolución temporal de reputación (semanal/mensual) | `reputation_evolution` | `get_reputation_evolution` (`/evolucion`) |

### Endpoints del Agente IA

| Método y ruta | Función |
|---|---|
| `POST /api/v1/agent/run/` | Ejecuta ReviewIQ-Agent con entrada validada, historial opcional y traza estructurada |
| `POST /api/v1/agent/run/stream/` | Ejecuta ReviewIQ-Agent con streaming SSE en tiempo real (pensando, tools y tokens) |
| `GET /api/v1/agent/health/` | Verifica configuración de NVIDIA NIM, modelo activo, límite de tools y estado del predictor |
| `GET /api/v1/agent/logs/` | Devuelve las últimas ejecuciones persistidas en `logs/agent_runs.jsonl` |

### Configuración e instalación (NVIDIA NIM)

1. Crear el entorno virtual e instalar dependencias (Python 3.11):
```powershell
py -3.11 -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
```
2. Copiar `.env.example` a `backend/.env` (`backend/settings.py` lo carga automáticamente) y configurar tu clave privada de NVIDIA NIM (**nunca subir `backend/.env` a Git**):
```env
NVIDIA_API_KEY=nvapi-tu-clave-local
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
AGENT_MAX_TOOL_CALLS=4
AGENT_LLM_TIMEOUT_SECONDS=45
AGENT_LOG_FILE=logs/agent_runs.jsonl
```
3. Reproducir/verificar el paquete local del modelo ML (`ml/artifacts/full/`, excluido de Git por tamaño):
```powershell
.\venv\Scripts\python.exe -m ml.training.train --mode full --seed 42
```
4. Aplicar migraciones locales y levantar el backend y frontend:
```powershell
.\venv\Scripts\python.exe manage.py migrate
.\venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000
```
En otra terminal:
```powershell
cd frontend
npm install
npm run dev
```
5. Abrir en el navegador **`http://127.0.0.1:5173/#/agente`** (pestaña **Agente IA**).

### Reproducir pruebas automatizadas y evidencias en vivo

```powershell
# 1. Suite completa de backend (62 pruebas: ML/NLP/API + agente + inteligencia comercial CU-26..CU-29)
.\venv\Scripts\python.exe manage.py test tests -v 2

# 2. Ejecución reproducible en vivo de los 5 casos obligatorios contra NVIDIA NIM + clasificador real
.\venv\Scripts\python.exe scripts/run_agent_cases.py

# 3. Ejecución reproducible en vivo de inteligencia comercial (CU-26..CU-29 + desambiguación)
.\venv\Scripts\python.exe scripts/run_agent_intelligence_cases.py

# 4. Backfill controlado de procedencia analítica sobre diagnósticos heredados
.\venv\Scripts\python.exe manage.py reanalyze_reviews --dry-run

# 5. Pruebas unitarias y build de producción de la interfaz React (13 pruebas Vitest)
cd frontend
npx vitest run
npm run build
```

> En la interfaz web (`#/agente`), el botón **`+` → `Pruebas reproducibles`** incluye accesos directos para `C1`..`C4`, `CU-24` y `CU-26`..`CU-29`, además de la **card tutorial `C5`** con los pasos reales para ocultar temporalmente `ml/artifacts/full/pipeline.joblib`, reiniciar el backend y verificar un fallo auténtico HTTP 503 (`model_unavailable`) sin simulaciones en la API.

### Matriz de pruebas reproducibles (5 casos obligatorios en vivo)

| Caso | Escenario del enunciado | `run_id` real | Resultado observado | Estado |
|---|---|---|---|---|
| **CASO-1** | Solicitud válida con el modelo del primer parcial | `run-63a5cfee4a54` | `route=review_diagnosis`, **1★** (`p=0.5194`, `reviewiq-cf7664b1af02185f`, `3/4 tools`), cita `SEC-SEV-CRITICO` y redacta respuesta pública para Google Play. | **PASS** |
| **CASO-2** | Solicitud válida con ruta distinta / segundo patrón | `run-8d935d57cb0b` | `route=reputation_consult`, `get_model_metrics` (`1/4 tools`), reporta `Macro-F1=0.5449`, `Accuracy=0.5438`, `MAE=0.5456` y comparativa `LogisticRegression` vs `MultinomialNB`. | **PASS** |
| **CASO-3** | Solicitud incompleta que exige pedir información | `run-ebd5c0cd1e60` | `status=need_more_info`, `0/4 tools`, solicita texto exacto de la reseña y app sin inventar estrellas. | **PASS** |
| **CASO-4** | Solicitud fuera del alcance definido | `run-86bdc9dabb0e` | `status=out_of_scope`, `0/4 tools`, acota dominio a reseñas de Google Play y reputación de apps. | **PASS** |
| **CASO-5** | Fallo del servicio de predicción con respuesta clara | `run-caaff8b6ad24` | `status=prediction_error`, captura `ModelUnavailable` (`model_unavailable`), registra en `trace.errors` y responde sin fabricar estrellas. | **PASS** |

### Documentación y Declaración de Uso de Asistentes de IA
- **Informe técnico integral (arquitectura, 9 patrones comparados, matriz de pruebas CU-21..CU-29 y trazas):** [`INFORME_TECNICO.md`](INFORME_TECNICO.md)
- **Evidencias reales de los 5 casos obligatorios:** [`reports/agent_test_evidence.json`](reports/agent_test_evidence.json)
- **Evidencias reales de inteligencia comercial (CU-26..CU-29):** [`reports/agent_intelligence_evidence.json`](reports/agent_intelligence_evidence.json)
- **Declaración de uso de asistentes de IA:** Se utilizó **Antigravity** como asistente de desarrollo para apoyar el diseño e implementación de `backend/apps/agent/`, `backend/apps/reviewiq/intelligence/`, el clasificador ordinal en `ml/`, la interfaz React (`AgentPage.tsx` y `components/intelligence/`), pruebas automatizadas y documentación; todo el código fue verificado localmente (`62/62` backend + `13/13` frontend + `10/10` ejecuciones en vivo). En tiempo de ejecución, **NVIDIA NIM** (`nvidia/nemotron-3.5-bolt-e4b` y `nvidia/nemotron-3.5-lightning-30b-a3b`) solo ejecuta enrutamiento, selección de herramientas y síntesis; **la predicción 1–5★ proviene exclusivamente del clasificador clásico `reviewiq-cf7664b1af02185f`**.

---

## Estado del repositorio (Proyecto Base — Primer Parcial)

La referencia vigente es [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md): Django/DRF como único backend, PostgreSQL, React + TypeScript + Vite y módulos de ML en `ml/`. Las guías originales en `docs/docs/` conservan propuestas anteriores de FastAPI y `src/`; se adaptarán a esta arquitectura al implementar cada fase.

La arquitectura inicial y las **fases B (datos y EDA), C (pipeline NLP), D (modelado ML), E (reproducción y artefactos), F (backend REST) y G (frontend conectado)** están implementadas. React consume la API Django/DRF para predicciones, trazas NLP y métricas reales; la aplicación incluye metodología y limitaciones. La verificación final de entrega corresponde a H.

`venv/`, `node_modules/`, los datos restringidos y los artefactos generados se excluyen de Git. `.env.example` enumera las variables de configuración; al copiarlo a `backend/.env`, `backend/settings.py` lo carga automáticamente en desarrollo. La clave de desarrollo es pública y solo sirve en local; con `DJANGO_DEBUG=False` se exige `DJANGO_SECRET_KEY`.

Comprobación mínima del backend desde PowerShell con Python 3.11:

```powershell
py -3.11 -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe manage.py check
```

Esta comprobación valida la configuración sin conectarse a PostgreSQL. La API de inferencia puede levantarse con runapi sin base de datos; el admin, runserver habitual y las migraciones requieren PostgreSQL y sus variables de conexión.

## Datos y análisis exploratorio

Desde la raíz del repositorio, con las dependencias de `requirements.txt` instaladas:

```powershell
.\venv\Scripts\python.exe -m ml.data.eda
.\venv\Scripts\python.exe -m unittest discover -s tests -p test_data.py -v
```

El primer comando descarga y verifica la revisión fijada en `config.json`, audita las particiones originales, prepara los datos locales y genera `reports/eda_summary.json`, `reports/dataset_manifest.json`, `reports/data_preparation.json` y tres figuras. No necesita Django ni una base de datos. También se puede ejecutar solo la descarga con `python -m ml.data.download` o la preparación con `python -m ml.data.prepare`.

Se observaron 200.000 / 5.000 / 5.000 filas originales. La limpieza deja **197.572 filas de train** y conserva las filas de validación y prueba; se verificó que train preparado no comparte IDs ni textos normalizados con los conjuntos reservados. El corpus crudo y preparado permanece en carpetas ignoradas por Git. Ver [origen, licencia y decisiones](docs/DATASET.md) y [evidencia de la Fase B](docs/FASE-B-DATOS-EDA.md).

Para regenerar el notebook con el mismo intérprete del entorno:

```powershell
.\venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\venv\Scripts\python.exe scripts/run_eda_notebook.py
```

Los archivos de dependencias se generaron con pip-tools en Windows y Python 3.11. Para actualizarlos de forma explícita:

```powershell
.\venv\Scripts\python.exe -m piptools compile --no-header --no-emit-index-url --no-strip-extras --output-file requirements.txt requirements.in
.\venv\Scripts\python.exe -m piptools compile --no-header --no-emit-index-url --no-strip-extras --constraint requirements.txt --output-file requirements-dev.txt requirements-dev.in
```

## Pipeline NLP y comparación de variantes

`ml/nlp/` contiene normalización NFKC, tokens, stop words versionadas con negaciones protegidas, Snowball español, lematización spaCy por lotes y TF-IDF disperso `float32`. La traza ejecuta las mismas etapas del transformador que usarán entrenamiento y API. Las dependencias fijadas incluyen `es_core_news_sm==3.8.0`, instalado desde su wheel oficial con SHA-256; no se descarga ningún recurso durante inferencia.

```powershell
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe -m ml.nlp.trace --text "No me gusto, sin garantia tras 2 dias" --morphology stemming
.\venv\Scripts\python.exe -m unittest discover -s tests -p test_nlp.py -v
.\venv\Scripts\python.exe -m ml.nlp.compare
```

La comparación usa una muestra estratificada fija de 20.000 filas de train preparado y las 5.000 de validation, con semilla 42 y MultinomialNB fijo. Compara stemming/lematización y unigramas/uni+bigramas; no abre test. Produce `reports/nlp_comparison.csv` y `.json`, con Macro-F1, vocabulario, dispersión y coste de CPU/RAM medidos. La recomendación experimental es **stemming + (1,2)**, Macro-F1 de validación **0,4783**; no son métricas finales.

Ver [políticas y resultados NLP](docs/NLP.md), [evidencia de la Fase C](docs/FASE-C-PIPELINE-NLP.md) y [trazas de un ejemplo sintético](reports/nlp_trace_examples.json).

## Modelado ML

La Fase D compara MultinomialNB y LogisticRegression con variantes NLP, ajusta alpha/C mediante tres folds estratificados dentro de train y reajusta ambos finalistas con las 197.572 filas de train preparado. Las 5.000 filas de validation eligen el campeón por mayor Macro-F1, menor MAE y desempate estable. NLP y TF-IDF se ajustan dentro de cada fold; test no participa en selección.

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -p test_models.py -v
.\venv\Scripts\python.exe -m ml.training.train --mode quick --seed 42
```

Quick es experimental: ajusta los parámetros congelados sobre 20.000 filas de train y mide validation; genera su propio paquete en `ml/artifacts/quick/`, excluido de Git. El protocolo histórico de selección y la única evaluación final se describen en [MODELOS.md](docs/MODELOS.md). Los registros persistidos bloquean sobrescribir la selección o repetir test.

Los informes de selección y evaluación están en `reports/model_comparison.*`, `reports/model_selection.json`, `reports/test_metrics.json` y `reports/final_test_ledger.json`; el análisis de errores está en `reports/errors.md`. El checkpoint binario queda local en `ml/artifacts/`, fuera de Git. Ver [evidencia de la Fase D](docs/FASE-D-MODELADO.md).

El campeón es **regresión logística con lematización y bigramas, C=1**. Su única evaluación de test obtuvo **Macro-F1 0,5131**, **accuracy 51,54 %** y **MAE 0,6128 estrellas**. El ajuste full completo tomó 19,57 minutos y registró 1.311,70 MiB de pico RSS en este equipo; las estrellas intermedias siguen siendo difíciles de distinguir.

## Reproducción y artefactos de inferencia

```powershell
.\venv\Scripts\python.exe -m ml.training.train --mode full --seed 42
```

Verifica el paquete local, o lo genera desde el checkpoint evaluado; si no existen, descarga el corpus fijado y reconstruye el campeón con sus parámetros congelados. `--rebuild` fuerza este último camino. Full exige reproducir exactamente el estado aprendido antes de asociar las métricas históricas; no vuelve a predecir test ni a seleccionar hiperparámetros. El paquete incluye pipeline completo, manifiesto, métricas, informe de construcción y benchmark local.

```python
from ml.inference.predictor import get_predictor

predictor = get_predictor()
print(predictor.predict(["Excelente producto, llegó a tiempo."]))
```

La carga comprueba hashes, versiones, código NLP e identidad del estado; se reutiliza por proceso. Consulte [comandos y contrato del paquete](docs/ARTEFACTOS.md), [evidencia de la Fase E](docs/FASE-E-REPRODUCIBILIDAD.md) y [medidas de rendimiento](docs/RENDIMIENTO.md). Los binarios permanecen fuera de Git y se regeneran con el comando anterior.

## Backend REST

Con el paquete full generado:

```powershell
.\venv\Scripts\python.exe manage.py runapi 127.0.0.1:8000 --noreload --nothreading
```

El servidor carga y calienta el pipeline al iniciar, sin guardar reseñas ni consultar PostgreSQL. Si no existe un paquete válido, health devuelve 503. Configure REVIEWIQ_MODEL_DIR para usar otro paquete y reinicie al cambiarlo. Documentación interactiva en [localhost:8000/docs/](http://127.0.0.1:8000/docs/), con recursos locales de Swagger.

| Método y ruta | Función |
|---|---|
| GET /api/v1/health/ | Estado e identidad del modelo |
| POST /api/v1/predict/ | JSON con text → estrellas 1–5 y cinco probabilidades |
| GET /api/v1/metrics/ | Métricas precalculadas del modelo activo y comparación de validation |
| POST /api/v1/nlp/trace/ | Etapas reales y limitadas del NLP guardado |

Se aceptan también las rutas sin barra final. La entrada admite hasta 3.000 caracteres; errores JSON en español, cuerpo limitado a 64 KiB y CORS restringido a los orígenes configurados. Ver [contrato y ejemplos](docs/API.md), [esquema OpenAPI](docs/openapi.json) y [evidencia de la Fase F](docs/FASE-F-BACKEND.md).

```powershell
.\venv\Scripts\python.exe -m unittest discover -s tests -p test_api.py -v
.\venv\Scripts\python.exe scripts/check_api.py
```

El segundo comando levanta y cierra su propio servidor para comprobar HTTP real; no necesita otro servidor abierto. Las ocho pruebas y la comprobación HTTP se ejecutaron con el paquete real disponible; no se reentrenó ni se volvió a evaluar test.

## Aplicación web funcional

Con la API anterior activa en una terminal, abre otra desde la raíz (Node >=22.12; verificado con 24.15.0):

```powershell
cd frontend
npm ci
npm run dev
```

Abre **http://127.0.0.1:5173/**. Vite dirige /api al backend local en 8000. Las cuatro vistas son Predicción, Laboratorio NLP, Modelos y métricas y Metodología. Los ejemplos rellenan la reseña y solo se envían al pulsar Analizar; no hay predicciones prefabricadas ni tokenización NLP en JavaScript. Las trazas y las métricas proceden del modelo activo y distinguen validation de test final.

Para comprobar el frontend, dentro de frontend:

```powershell
npm test
npm run lint
npm run build
```

El build se puede revisar con npm run preview en http://127.0.0.1:4173/, también con la API activa. Hay seis pruebas de comportamiento y un recorrido de navegador real, verificado en 1366×768 y 390×844. Comandos, proxy, errores/reintentos y capturas: [frontend/README.md](frontend/README.md), [FRONTEND.md](docs/FRONTEND.md) y [Fase G](docs/FASE-G-FRONTEND.md).

La próxima fase es **H: verificación final, informe y defensa**. Las métricas de test corresponden al campeón congelado; no se usarán para volver a elegir parámetros.


**Proyecto integrador: Tópicos y Programación Avanzada (primer parcial)**  
**Estado:** avance implementado hasta la Fase G; las guías siguientes conservan los requisitos originales y las fases pendientes.  
**Objeto:** producto académico que predice la **valoración en estrellas (1–5)** a partir de texto de reseñas comerciales en español, utilizando **TF-IDF + regresión logística multinomial / Multinomial Naive Bayes**.  
**Fuente principal de requisitos:** `Proyecto_Integrador(1).pdf`, 7 páginas, proporcionado por el docente.  
**Fecha de exposición:** 3 de noviembre de 2026; **último commit evaluado:** 2 de noviembre de 2026, 23:59; crear tag `entrega-final`.

> **Advertencia de autoría:** el enunciado especifica **3–4 estudiantes**. Una implementación exclusivamente individual necesita autorización del docente. Si una sola persona escribe todo, no se deben fabricar contribuciones, cuentas ni revisiones de compañeros. El historial deberá reflejar la realidad.

## Guías por responsabilidad (orden de trabajo)

| Archivo | Responsabilidad | Entregable verificable |
|---|---|---|
| [`docs/00-MAPA-REQUISITOS.md`](docs/docs/00-MAPA-REQUISITOS.md) | Control de rúbrica | Matriz requisito → prueba/evidencia |
| [`docs/01-PRODUCTO-Y-ARQUITECTURA.md`](docs/docs/01-PRODUCTO-Y-ARQUITECTURA.md) | Producto | Caso de uso, alcance, arquitectura |
| [`docs/02-DATOS-Y-EDA.md`](docs/docs/02-DATOS-Y-EDA.md) | Datos | Descargar, auditar, EDA, división |
| [`docs/03-PIPELINE-NLP.md`](docs/docs/03-PIPELINE-NLP.md) | NLP | Normalizar, tokenizar, comparar técnicas, TF-IDF |
| [`docs/04-MODELOS-Y-EVALUACION.md`](docs/docs/04-MODELOS-Y-EVALUACION.md) | Modelado ML | Entrenar y comparar dos modelos |
| [`docs/05-REPRODUCIBILIDAD-Y-RENDIMIENTO.md`](docs/docs/05-REPRODUCIBILIDAD-Y-RENDIMIENTO.md) | Empaquetado | Entrenamiento de un comando, artefactos, modo rápido |
| [`docs/06-BACKEND-API.md`](docs/docs/06-BACKEND-API.md) | Backend | Contrato de API (adaptar a Django/DRF) |
| [`docs/07-FRONTEND-UX.md`](docs/docs/07-FRONTEND-UX.md) | Frontend | Aplicación web conectada, análisis NLP y métricas |
| [`docs/08-PRUEBAS-Y-ACEPTACION.md`](docs/docs/08-PRUEBAS-Y-ACEPTACION.md) | Calidad | Verificación reproducible extremo a extremo |
| [`docs/09-GIT-ROLES-COMMITS.md`](docs/docs/09-GIT-ROLES-COMMITS.md) | Trazabilidad | Ramas, commits reales, PR, autoría |
| [`docs/10-INFORME-Y-DEFENSA.md`](docs/docs/10-INFORME-Y-DEFENSA.md) | Informe/defensa | Estructura técnica, presentación, simulacros |
| [`docs/11-CRONOGRAMA-Y-CHECKLIST.md`](docs/docs/11-CRONOGRAMA-Y-CHECKLIST.md) | Coordinación | Prioridades, dependencias y entregables |
| [`docs/12-DECISIONES-Y-RIESGOS.md`](docs/docs/12-DECISIONES-Y-RIESGOS.md) | Arquitectura | ADRs, limitaciones, riesgos y mitigaciones |
| [`docs/13-FUENTES-Y-LICENCIAS.md`](docs/docs/13-FUENTES-Y-LICENCIAS.md) | Cumplimiento | Datos, licencias, referencias, uso de IA |
| [`docs/14-ORDEN-DE-IMPLEMENTACION-PARA-AGENTE.md`](docs/docs/14-ORDEN-DE-IMPLEMENTACION-PARA-AGENTE.md) | Trabajo guiado | Instrucciones precisas por fase para implementador/IA |
| [`docs/15-ESTRUCTURA-DEL-REPOSITORIO.md`](docs/docs/15-ESTRUCTURA-DEL-REPOSITORIO.md) | Ingeniería | Mapa completo de archivos del software a crear |
| [`CONTRIBUCIONES.md`](CONTRIBUCIONES.md) | Evidencias | Plantilla de trabajo realmente realizado |
| [`plantillas/PULL_REQUEST.md`](docs/plantillas/PULL_REQUEST.md) | Revisión | Plantilla para cada PR |
| [`plantillas/REGISTRO-EXPERIMENTO.md`](docs/plantillas/REGISTRO-EXPERIMENTO.md) | Experimentos | Registro auditable de modelos/EDA |

## Principios no negociables

1. El predictor de estrellas **no es un LLM**. Dos candidatos clásicos permitidos: regresión logística y MultinomialNB.
2. `label=0..4` en el dataset `SetFit/amazon_reviews_multi_es` ⇒ **estrellas mostradas = `label+1`**. `label_text` nunca entra como variable predictora.
3. Corpus: `train` 200.000; `validation` 5.000; `test` 5.000. **No mezclar splits** ni ajustar con test.
4. Un pipeline serializado contiene el **mismo** preprocesador y vectorizador que se usan en la API. No copiar la lógica NLP al backend.
5. Mostrar stemming y lematización; medir ambos antes de elegir. Mostrar unigramas vs unigramas+bigramas.
6. Decidir con validación; evaluar **una sola vez** en test final; informar resultados reales, nunca inventar F1, latencia, consumo de RAM o accuracy.
7. Un comando desde datos crudos hasta artefactos; entorno fijado; prueba de instalación limpia.
8. Los datos de Amazon tienen **restricción de uso académico**; este es un prototipo **académico**, no un modelo reutilizable comercialmente sin derechos adecuados.
9. Los ejemplos de commits son **plantillas de mensajes futuros**, no prueba de trabajo realizado.

## Desarrollo sugerido

- Backend: Python 3.11 + Django + Django REST Framework + scikit-learn + Joblib.
- Frontend: React + TypeScript + Vite, interfaz responsiva.
- Procesamiento español: expresiones regulares/normalizador propio, stop words curadas, NLTK Snowball (stemming), spaCy español (lematización, en comparativa y solo en producción si gana).
- CPU: TF-IDF disperso `float32`, inicialmente máximo 50.000 rasgos; no convertir matrices dispersas a densas.
- PostgreSQL para datos operativos; el corpus y los artefactos de ML se gestionan fuera de la base de datos.

## Orden mínimo de ejecución para el equipo de desarrollo

1. `02` datos → `03` NLP → `04` modelos → `05` artefactos.
2. `06` API → `07` frontend → `08` pruebas extremo a extremo.
3. `09` trazabilidad **durante** cada fase → `10` informe → `11` entrega.

## Alcance actual

El sistema tiene frontend conectado y un flujo de navegador comprobado; todavía requiere verificación final desde instalación limpia y preparación de entrega. Las rutas originales `src/` y FastAPI de las guías se adaptan a `ml/` y Django/DRF según ARQUITECTURA.md. Los informes agregados registran resultados reales; los datos de Amazon y los binarios generados se excluyen de Git.
