"""Factorías para reutilizar las mismas etapas en experimentos y producción."""

import json

import numpy as np
from sklearn.base import BaseEstimator
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import FeatureUnion, Pipeline

from ml.config import ROOT
from ml.nlp.tokenize import split_tokens
from ml.nlp.transformer import ReviewTextPreprocessor


def nlp_settings() -> dict:
    return json.loads((ROOT / "config.json").read_text(encoding="utf-8"))["nlp"]


def build_vectorizer(
    ngram_range: tuple[int, int] = (1, 2),
    *,
    max_features: int = 50000,
    min_df: int = 2,
    max_df: float = 0.98,
    char_ngram_range: tuple[int, int] | None = None,
    char_max_features: int = 200000,
    char_min_df: int = 3,
):
    word = TfidfVectorizer(
        tokenizer=split_tokens, token_pattern=None, preprocessor=None, lowercase=False,
        strip_accents=None, stop_words=None, ngram_range=ngram_range,
        max_features=max_features, min_df=min_df, max_df=max_df,
        sublinear_tf=True, dtype=np.float32,
    )
    if not char_ngram_range:
        return word
    char = TfidfVectorizer(
        analyzer="char_wb", preprocessor=None, lowercase=False,
        strip_accents=None, ngram_range=tuple(char_ngram_range),
        max_features=char_max_features, min_df=char_min_df, max_df=max_df,
        sublinear_tf=True, dtype=np.float32,
    )
    return FeatureUnion([("word", word), ("char", char)])


def tfidf_metadata(vectorizer) -> dict:
    """Devuelve metadatos homogéneos tanto para TfidfVectorizer como para FeatureUnion."""
    if isinstance(vectorizer, FeatureUnion):
        parts = dict(vectorizer.transformer_list)
        word = parts["word"]
        char = parts.get("char")
        meta = {
            "ngram_range": list(word.ngram_range),
            "min_df": word.min_df,
            "max_df": word.max_df,
            "max_features": word.max_features,
            "sublinear_tf": word.sublinear_tf,
        }
        if char is not None:
            meta["char_ngram_range"] = list(char.ngram_range)
            meta["char_max_features"] = char.max_features
            meta["char_min_df"] = char.min_df
        return meta
    return {
        name: getattr(vectorizer, name)
        for name in ("ngram_range", "min_df", "max_df", "max_features", "sublinear_tf")
    }


def tfidf_feature_count(vectorizer) -> int:
    if isinstance(vectorizer, FeatureUnion):
        return sum(len(sub.vocabulary_) for _, sub in vectorizer.transformer_list)
    return len(vectorizer.vocabulary_)


def build_pipeline(
    *, morphology: str = "stemming", ngram_range: tuple[int, int] = (1, 2),
    classifier: BaseEstimator | None = None, max_features: int = 50000,
    min_df: int = 2, max_df: float = 0.98,
    char_ngram_range: tuple[int, int] | None = None,
    char_max_features: int = 200000, char_min_df: int = 3,
    **preprocessing,
) -> Pipeline:
    steps = [
        ("nlp", ReviewTextPreprocessor(morphology=morphology, **preprocessing)),
        ("tfidf", build_vectorizer(
            ngram_range,
            max_features=max_features,
            min_df=min_df,
            max_df=max_df,
            char_ngram_range=char_ngram_range,
            char_max_features=char_max_features,
            char_min_df=char_min_df,
        )),
    ]
    if classifier is not None:
        steps.append(("classifier", classifier))
    return Pipeline(steps)
