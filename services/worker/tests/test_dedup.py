import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dedup import NEAR_DUP_MAX_DISTANCE, hamming, simhash64  # noqa: E402

ARTICLE = (
    "Qwen3 is a family of open weight language models released under the Apache 2.0 license. "
    "The smallest variant has four billion parameters and runs in about 2.6 GB of RAM on a laptop. "
    "Benchmarks show strong results on reasoning and coding tasks compared with models of similar size. "
    "The team also published quantized builds for local inference with Ollama and llama.cpp. "
    "Context length reaches 32768 tokens and the tokenizer covers more than one hundred languages. "
    "Training used a mix of web text, code and synthetic data filtered for quality and safety. "
    "Developers can fine tune the models with standard tooling and deploy them behind an OpenAI compatible API."
)
OTHER = (
    "The harvest festival takes place every autumn in the old market square, where farmers sell apples, "
    "pumpkins and homemade cider. Children paint their faces and follow the brass band through narrow streets "
    "while the bakers hand out warm bread. In the evening a bonfire is lit near the river and neighbours share "
    "stories about past winters, long journeys and the year the bridge collapsed after the flood."
)


def test_identical_text_distance_zero():
    assert hamming(simhash64(ARTICLE), simhash64(ARTICLE)) == 0


def test_small_edits_and_boilerplate_stay_close():
    edited = ARTICLE.replace("laptop", "notebook").replace("strong", "solid")
    boiler = "Subscribe to our newsletter. " + ARTICLE + " Share this article on social media. All rights reserved."
    a = simhash64(ARTICLE)
    assert hamming(a, simhash64(edited)) <= 12  # a handful of shingles changed; far below unrelated (~32)
    assert hamming(a, simhash64(boiler)) <= 12


def test_case_accent_punctuation_insensitive():
    assert simhash64(ARTICLE.upper()) == simhash64(ARTICLE)
    assert simhash64("Café, déjà-vu! " + ARTICLE) == simhash64("cafe deja vu " + ARTICLE)


def test_unrelated_texts_far_apart():
    assert hamming(simhash64(ARTICLE), simhash64(OTHER)) > 15


def test_signed_64_bit_range_and_symmetry():
    seen = [simhash64(t) for t in (ARTICLE, OTHER, OTHER + ARTICLE, ARTICLE[::-1])]
    assert all(-(1 << 63) <= s < (1 << 63) for s in seen)
    assert hamming(-1, 0) == 64 and hamming(-(1 << 63), (1 << 63) - 1) == 64
    assert hamming(seen[0], seen[1]) == hamming(seen[1], seen[0])


def test_too_short_is_none():
    assert simhash64("") is None and simhash64("only a few words here") is None
    assert simhash64(None) is None


def test_threshold_constant():
    assert NEAR_DUP_MAX_DISTANCE == 10  # tuned on eval/dedup_pairs.jsonl
