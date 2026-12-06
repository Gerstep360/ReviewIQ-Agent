"""Clasificadores clásicos autorizados y su pipeline NLP compartido."""

import json

import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.linear_model import LogisticRegression
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import Pipeline

from ml.config import ROOT
from ml.nlp.pipeline import build_pipeline, nlp_settings

MODEL_NAMES = ("MultinomialNB", "LogisticRegression", "OrdinalLogisticRegression")


class OrdinalLogisticRegression(ClassifierMixin, BaseEstimator):
    """Clasificador ordinal acumulativo (Frank & Hall, 2001) basado en LogisticRegression.

    Entrena K-1 clasificadores binarios de Regresión Logística para las fronteras
    ordenadas P(y >= k), k in {1, 2, 3, 4}, explota el orden natural 1★ < 2★ < 3★ < 4★ < 5★
    y reconstruye probabilidades válidas que suman 1.0 por muestra.
    """

    def __init__(
        self,
        C: float = 0.7,
        solver: str = "saga",
        tol: float = 1e-3,
        max_iter: int = 200,
        random_state: int = 42,
    ) -> None:
        self.C = C
        self.solver = solver
        self.tol = tol
        self.max_iter = max_iter
        self.random_state = random_state

    def fit(self, X, y):
        y_arr = np.asarray(y, dtype=int)
        self.classes_ = np.unique(y_arr)
        if not np.array_equal(self.classes_, np.arange(5)):
            raise ValueError("OrdinalLogisticRegression requiere las 5 clases ordenadas 0..4.")
        self.estimators_ = []
        self.n_iter_ = []
        for threshold in range(1, 5):
            binary_y = (y_arr >= threshold).astype(int)
            clf = LogisticRegression(
                C=self.C,
                solver=self.solver,
                tol=self.tol,
                max_iter=self.max_iter,
                random_state=self.random_state,
            )
            clf.fit(X, binary_y)
            self.estimators_.append(clf)
            self.n_iter_.append(int(np.asarray(clf.n_iter_).max()))
        return self

    def predict_proba(self, X) -> np.ndarray:
        cumulative = np.column_stack([clf.predict_proba(X)[:, 1] for clf in self.estimators_])
        # Garantiza monotonicidad P(y>=1) >= P(y>=2) >= P(y>=3) >= P(y>=4)
        cumulative = np.minimum.accumulate(cumulative, axis=1)
        probs = np.column_stack([
            1.0 - cumulative[:, 0],
            cumulative[:, 0] - cumulative[:, 1],
            cumulative[:, 1] - cumulative[:, 2],
            cumulative[:, 2] - cumulative[:, 3],
            cumulative[:, 3],
        ])
        probs = np.clip(probs, 1e-6, 1.0).astype(np.float64)
        probs /= probs.sum(axis=1, keepdims=True)
        return probs

    def predict(self, X) -> np.ndarray:
        return self.classes_[np.argmax(self.predict_proba(X), axis=1)]


def model_settings() -> dict:
    return json.loads((ROOT / "config.json").read_text(encoding="utf-8"))["models"]


def make_classifier(name: str, *, seed: int = 42, parameter: float = 1.0, max_iter: int = 500):
    if name == "MultinomialNB":
        return MultinomialNB(alpha=parameter)
    if name == "LogisticRegression":
        return LogisticRegression(C=parameter, solver="lbfgs", max_iter=max_iter, random_state=seed)
    if name == "OrdinalLogisticRegression":
        return OrdinalLogisticRegression(C=parameter, solver="saga", tol=1e-3, max_iter=min(max_iter, 200), random_state=seed)
    raise ValueError("Solo se admiten MultinomialNB, LogisticRegression y OrdinalLogisticRegression.")


def model_pipeline(name: str, morphology: str, ngram_range: tuple[int, int], *, seed: int, parameter: float = 1.0) -> Pipeline:
    nlp = nlp_settings()
    return build_pipeline(
        morphology=morphology, ngram_range=ngram_range,
        classifier=make_classifier(name, seed=seed, parameter=parameter, max_iter=model_settings()["logistic_max_iter"]),
        **nlp["preprocessing"], **nlp["tfidf"],
    )
