"""Offline development and verification on the public speechocean762 test parquet.

Run with 'uv run --with pyarrow python -m scripts.evaluate_pronunciation FILE'.
The calibration mode never sees the evaluation speakers. Neither mode writes
recordings, speaker identities or changes to the application.
"""

import argparse
import hashlib
import io
import wave
from collections import Counter
from pathlib import Path

import numpy as np

from app.acoustic import Recognizer
from app.engine import RATE, NoSpeech
from app.phonetics import parse_words
from app.pronunciation import observations, report, sentence_features, word_features

DATA_SHA = "c951056c8bbc52f776b571c0d02f46b6753f49774a8526f130fcf89400736e98"


def examples(path: Path, calibration: bool):
    import pyarrow.parquet as pq

    with path.open("rb") as handle:
        if hashlib.file_digest(handle, "sha256").hexdigest() != DATA_SHA:
            raise ValueError(
                "Expected the pinned speechocean762 test split, see docs/pronunciation.md"
            )
    for batch in pq.ParquetFile(path).iter_batches(batch_size=50):
        for row in batch.to_pylist():
            if row["age"] < 18 or bool(int(row["speaker"]) % 3) != calibration:
                continue
            with wave.open(io.BytesIO(row.pop("audio")["bytes"])) as handle:
                assert (handle.getframerate(), handle.getsampwidth(), handle.getnchannels()) == (
                    RATE,
                    2,
                    1,
                )
                yield row, handle.readframes(handle.getnframes())


def print_fit(name, rows):
    if not rows:
        return
    x, y = zip(*rows, strict=True)
    values = np.linalg.lstsq(np.array(x), np.array(y), rcond=None)[0]
    print(name, len(rows), "coefficients", np.round(values, 2).tolist())


def print_stats(name, rows):
    if len(rows) < 2:
        return
    scores = np.array(rows)
    mae = abs(scores[:, 0] - scores[:, 1]).mean()
    corr = np.corrcoef(scores.T)[0, 1]
    print(f"{name}: {len(rows)} | MAE {mae:.2f}/100 | Pearson r {corr:.3f}")


def benchmark(path: Path, calibration=False):
    rec = Recognizer()
    speakers = set()
    total = 0
    sentences, words = [], []
    flags = Counter()
    for row, pcm in examples(path, calibration):
        speakers.add(row["speaker"])
        total += 1
        if total % 100 == 0:
            print(f"Processed {total}", flush=True)
        refs = parse_words(row["text"])
        try:
            first, second, offset = rec.recognize(pcm)
        except NoSpeech:
            continue
        labels = row["words"]
        if calibration:
            if len(refs) != len(labels):
                continue
            items = list(observations(refs, first, second))
            for (_, sounds), label in zip(items, labels, strict=True):
                if sounds:
                    words.append((word_features(sounds), 10 * label["accuracy"]))
            phones = [s for _, sounds in items for s in sounds]
            if phones:
                features = sentence_features(phones, max(len(first), len(second)))
                if features[-1] >= 0.46:
                    sentences.append((features, 10 * row["accuracy"]))
            continue

        result = report(refs, first, second, offset, len(pcm) // 2)
        if result["score"] is None:
            continue
        sentences.append((result["score"], 10 * row["accuracy"]))
        if len(labels) != len(refs):
            continue
        for word, label in zip(result["words"], labels, strict=True):
            if word["score"] is None or word["text"].lower() != label["text"].lower():
                continue
            words.append((word["score"], 10 * label["accuracy"]))
            if len(word["phones"]) != len(label["phones-accuracy"]):
                continue
            for sound, human in zip(word["phones"], label["phones-accuracy"], strict=True):
                if sound["quality"] == "practice":
                    flags["flagged"] += 1
                    flags["under_1.5"] += int(human < 1.5)
                if sound.get("heard"):
                    flags["named"] += 1
                    flags["named_under_1.5"] += int(human < 1.5)

    print(f"{total} samples, {len(speakers)} speakers")
    if calibration:
        print_fit("Sentence", sentences)
        print_fit("Word", words)
    else:
        print_stats("Sentence", sentences)
        print_stats("Word", words)
        print("Comparable phone positions:", dict(flags))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path)
    parser.add_argument("--calibrate", action="store_true")
    args = parser.parse_args()
    benchmark(args.path, args.calibrate)
