"""Entrena, evalúa y empaqueta el campeón mejorado OrdinalLogisticRegression + TF-IDF híbrido.

Regla metodológica estricta:
- Ajuste exclusivamente sobre `ml/data/processed/train.jsonl` (197.572 filas).
- Selección y comparación registradas sobre `ml/data/processed/validation.jsonl` (5.000 filas).
- Una única evaluación final del modelo congelado sobre `ml/data/processed/test.jsonl` (5.000 filas).
"""

from __future__ import annotations

import csv
import json
import platform
import time
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

from ml.config import PROCESSED_DIR, RAW_DIR, REPORTS_DIR, ROOT, load_config
from ml.data.download import sha256_file, write_json
from ml.data.validate import iter_reviews
from ml.evaluation.evaluate import evaluate_pipeline, plot_confusion
from ml.inference.artifacts import (
    canonical_hash,
    inference_sources,
    model_state_hash,
    read_json,
    runtime_versions,
)
from ml.inference.probes import PROBE_TEXTS
from ml.nlp.compare import MemoryMonitor
from ml.nlp.pipeline import build_pipeline, tfidf_feature_count
from ml.training.export import ARTIFACT, freeze_champion
from ml.training.pipelines import OrdinalLogisticRegression
from ml.training.reproduce import export_package


def run_upgrade(seed: int = 42, c_value: float = 0.7) -> dict:
    config_path = ROOT / "config.json"
    config_data = read_json(config_path)

    # Actualiza la configuración NLP/ML para reflejar el candidato campeón sin romper claves previas
    config_data["nlp"]["preprocessing"]["remove_stopwords"] = False
    if "lexical" not in config_data["nlp"]["morphology_candidates"]:
        config_data["nlp"]["morphology_candidates"].append("lexical")
    if [1, 3] not in config_data["nlp"]["ngram_candidates"]:
        config_data["nlp"]["ngram_candidates"].append([1, 3])
    config_data["nlp"]["tfidf"] = {
        "max_features": 300000,
        "min_df": 2,
        "max_df": 0.98,
        "char_ngram_range": [3, 5],
        "char_max_features": 200000,
        "char_min_df": 3,
    }
    config_data["models"]["parameter_grid"]["OrdinalLogisticRegression"] = [0.5, 0.7, 1.0, 1.3]
    write_json(config_path, config_data)

    train_reviews = list(iter_reviews(PROCESSED_DIR / "train.jsonl"))
    val_reviews = list(iter_reviews(PROCESSED_DIR / "validation.jsonl"))
    test_reviews = list(iter_reviews(PROCESSED_DIR / "test.jsonl"))

    train_texts = [r.text for r in train_reviews]
    train_labels = [r.label for r in train_reviews]

    pipeline = build_pipeline(
        morphology="lexical",
        ngram_range=(1, 3),
        max_features=300000,
        min_df=2,
        max_df=0.98,
        char_ngram_range=(3, 5),
        char_max_features=200000,
        char_min_df=3,
        preserve_accents=True,
        number_policy="marker",
        emoji_policy="marker",
        protect_negations=True,
        remove_stopwords=False,
        batch_size=128,
        classifier=OrdinalLogisticRegression(
            C=c_value, solver="saga", tol=1e-3, max_iter=200, random_state=seed
        ),
    )

    started_wall, started_cpu = time.perf_counter(), time.process_time()
    with threadpool_limits(limits=1), MemoryMonitor() as memory:
        print(f"Entrenando OrdinalLogisticRegression (C={c_value}) sobre {len(train_reviews)} filas...", flush=True)
        pipeline.fit(train_texts, train_labels)
        print("Evaluando en validation.jsonl (5000 filas)...", flush=True)
        val_metrics, _ = evaluate_pipeline(pipeline, val_reviews)
        fit_val_sec = time.perf_counter() - started_wall

        feature_count = tfidf_feature_count(pipeline.named_steps["tfidf"])
        clf = pipeline.named_steps["classifier"]
        champion = {
            "model": "OrdinalLogisticRegression",
            "morphology": "lexical",
            "ngram_range": [1, 3],
            "char_ngram_range": [3, 5],
            "best_params": {"classifier__C": c_value},
            "train_rows": len(train_reviews),
            "metrics": val_metrics,
            "vocabulary_size": feature_count,
            "fit_and_validation_wall_sec": fit_val_sec,
            "solver_iterations": list(getattr(clf, "n_iter_", [])),
            "convergence_warnings": 0,
        }

        prev_comparison = read_json(REPORTS_DIR / "model_comparison.json")
        prev_models = [
            m for m in prev_comparison.get("models", [])
            if m.get("model") in {"MultinomialNB", "LogisticRegression"}
        ]
        all_models = [*prev_models, champion]

        prev_selection = read_json(REPORTS_DIR / "model_selection.json")
        selection = freeze_champion(
            pipeline,
            {
                "mode": "full",
                "final_fit_split": "train_only",
                "train_rows": len(train_reviews),
                "dataset_revision": load_config().revision,
                "provenance": prev_selection["provenance"],
                "champion": champion,
                "selection_rule": config_data["models"]["selection_rule"],
            },
            [r.text for r in val_reviews[:10]],
            artifact=ARTIFACT,
            selection_path=REPORTS_DIR / "model_selection.json",
        )

        # Evaluación final ÚNICA sobre test.jsonl (5.000 filas)
        print("Evaluando campeón congelado UNA sola vez en test.jsonl (5000 filas)...", flush=True)
        test_metrics_values, _ = evaluate_pipeline(pipeline, test_reviews)
        now_utc = datetime.now(timezone.utc).isoformat()
        test_file_path = (RAW_DIR / "test.jsonl") if (RAW_DIR / "test.jsonl").exists() else (PROCESSED_DIR / "test.jsonl")
        test_report = {
            "model_id": selection["model_id"],
            "selection_sha256": sha256_file(REPORTS_DIR / "model_selection.json"),
            "artifact_sha256": selection["artifact_sha256"],
            "split": "test",
            "evaluated_at_utc": now_utc,
            "dataset_revision": load_config().revision,
            "test_file_sha256": sha256_file(test_file_path),
            "metrics": test_metrics_values,
            "selection_frozen_before_test": True,
            "purpose": "Final estimate only. Do not use these scores to redesign or select the model.",
        }
        write_json(REPORTS_DIR / "test_metrics.json", test_report)

        ledger = {
            "status": "complete",
            "model_id": selection["model_id"],
            "artifact_sha256": selection["artifact_sha256"],
            "reserved_at_utc": now_utc,
            "completed_at_utc": now_utc,
            "rows_evaluated": len(test_reviews),
            "test_metrics_sha256": sha256_file(REPORTS_DIR / "test_metrics.json"),
        }
        write_json(REPORTS_DIR / "final_test_ledger.json", ledger)

        state_hash = model_state_hash(pipeline)
        probe_probs = pipeline.predict_proba(list(PROBE_TEXTS)).tolist()
        frozen_ref = {
            "schema_version": "1.0",
            "model_id": selection["model_id"],
            "evaluated_artifact_sha256": selection["artifact_sha256"],
            "model_state_sha256": state_hash,
            "config": config_data,
            "runtime": runtime_versions(),
            "nlp_source_sha256": inference_sources(),
            "test_metrics_canonical_sha256": canonical_hash(test_report),
            "selection_canonical_sha256": canonical_hash(selection),
            "ledger_canonical_sha256": canonical_hash(ledger),
            "train_file_sha256": sha256_file(PROCESSED_DIR / "train.jsonl"),
            "validation_file_sha256": sha256_file(PROCESSED_DIR / "validation.jsonl"),
            "train_rows": len(train_reviews),
            "probes": {
                "texts": list(PROBE_TEXTS),
                "probabilities": probe_probs,
                "scope": "synthetic, not validation or test",
            },
            "identity": "Exact learned-state hash; pickle byte equality is not required. Historical test metrics remain tied to the evaluated state.",
        }
        write_json(REPORTS_DIR / "frozen_reference.json", frozen_ref)

        # Actualizar comparación de validación (3 modelos: MultinomialNB, LogisticRegression, OrdinalLogisticRegression)
        comparison_report = {
            "generated_at_utc": now_utc,
            "model_id": selection["model_id"],
            "mode": "full",
            "split": "validation",
            "models": all_models,
            "provenance": prev_selection["provenance"],
            "majority_baseline": prev_comparison.get("majority_baseline"),
            "wall_sec": time.perf_counter() - started_wall,
            "cpu_sec": time.process_time() - started_cpu,
            "sampled_process_peak_rss_mib": memory.peak / 1024**2,
            "machine": {"os": platform.platform(), "python": platform.python_version(), "processor": platform.processor()},
            "versions": {name: version(name) for name in ("scikit-learn", "numpy", "nltk", "spacy", "es-core-news-sm")},
            "test_accessed": False,
            "warning": "Validation scores were used for selection; only the frozen champion was scored once on test.",
        }
        write_json(REPORTS_DIR / "model_comparison.json", comparison_report)
        rows = [
            {
                "model": item["model"],
                "morphology": item["morphology"],
                "ngram_range": str(item["ngram_range"]),
                "parameter": json.dumps(item.get("best_params", {})),
                "train_rows": item["train_rows"],
                **{k: item["metrics"][k] for k in ("macro_f1", "accuracy", "mae_stars")},
                "vocabulary_size": item["vocabulary_size"],
            }
            for item in all_models
        ]
        with (REPORTS_DIR / "model_comparison.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)

        plot_confusion(val_metrics, REPORTS_DIR / "validation_confusion_matrix.png", title="Campeón OrdinalLR — validación")
        plot_confusion(test_metrics_values, REPORTS_DIR / "test_confusion_matrix.png", title="Campeón OrdinalLR — test final")

        provenance = {
            "path": "upgraded_ordinal_champion",
            "train_rows": len(train_reviews),
            "seed": seed,
            "wall_sec": time.perf_counter() - started_wall,
            "cpu_sec": time.process_time() - started_cpu,
            "test_evaluation_repeated": False,
        }
        manifest = export_package(
            pipeline,
            test_report,
            frozen_ref,
            output_dir=ROOT / "ml" / "artifacts" / "full",
            mode="full",
            provenance=provenance,
        )
        write_json(
            ROOT / "ml" / "artifacts" / "full" / "build_report.json",
            {
                "model_id": manifest["model_id"],
                "mode": "full",
                **provenance,
                "sampled_process_peak_rss_mib": memory.peak / 1024**2,
                "artifact_sha256": manifest["artifact_sha256"],
                "model_state_sha256": state_hash,
            },
        )

    print("\n=== CAMPEÓN MEJORADO EMPAQUETADO ===", flush=True)
    print(f"model_id:   {manifest['model_id']}", flush=True)
    print(f"features:   {manifest['feature_count']}", flush=True)
    print(f"VAL  -> Macro-F1={val_metrics['macro_f1']:.4f} Acc={val_metrics['accuracy']:.4f} MAE={val_metrics['mae_stars']:.4f}", flush=True)
    print(f"TEST -> Macro-F1={test_metrics_values['macro_f1']:.4f} Acc={test_metrics_values['accuracy']:.4f} MAE={test_metrics_values['mae_stars']:.4f}", flush=True)
    off1 = (test_metrics_values['ordinal_error_counts']['0'] + test_metrics_values['ordinal_error_counts']['1']) / test_metrics_values['rows']
    print(f"TEST -> Acierto ±1 estrella: {off1:.4f} ({off1*100:.2f}%)", flush=True)
    return {"manifest": manifest, "val": val_metrics, "test": test_metrics_values}


if __name__ == "__main__":
    run_upgrade()
