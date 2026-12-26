"""Estimate sound clarity, separately from whether the transcript matches the script."""

from dataclasses import dataclass
from math import log
from statistics import fmean

from .acoustic import STRIDE, Recognizer, refine_cuts
from .alignment import Event, Match, align, allowed
from .engine import NoSpeech
from .phonetics import IPA, VOWELS, Word, base, parse_words, symbol


@dataclass(frozen=True)
class Evidence:
    margin: float
    sound: str | None
    supported: bool


def evidence(event: Event | None, choices: set[str]) -> Evidence:
    if event is None or event.sound in {"-", "?"}:
        return Evidence(-3, None, False)
    mass = sum(event.probabilities.get(p, 0) for p in choices)
    # Compare the clean target family against all competing non-blank sounds.
    # Bound the odds so either network can temper the other's confidence.
    margin = log(max(mass, 1e-7) / max(1 - mass, 1e-7))
    return Evidence(
        max(-8, min(margin, 8)),
        event.sound if not event.distorted else None,
        event.sound in choices or mass >= 0.3,
    )


@dataclass(frozen=True)
class Sound:
    ipa: str
    best: float
    other: float
    anchored: bool
    agreed: bool
    quality: str
    heard: str | None

    def public(self) -> dict:
        info = {"ipa": self.ipa, "quality": self.quality}
        if self.heard:
            info["heard"] = self.heard
        return info


def assess_phone(
    phones: tuple[str, ...], i: int, primary: Event | None, second: Event | None
) -> Sound:
    choices = allowed(phones, i)
    h, w = evidence(primary, choices), evidence(second, choices)
    high, low = max(h.margin, w.margin), min(h.margin, w.margin)
    supported = h.supported or w.supported
    agree = bool(h.sound and h.sound == w.sound and h.sound not in choices)
    # Require both recognizers to hear the same competing sound. Avoid a
    # substitution claim across a vowel/consonant boundary (often misalignment).
    phone = phones[i]
    same_kind = (base(phone) in VOWELS) == (h.sound in VOWELS)
    unstressed = phone.endswith("0") and h.sound in VOWELS
    quality = "clear" if high >= 0 and supported else "uncertain"
    heard = None
    if agree and same_kind and not unstressed and high < -2 and high + low < -7:
        quality = "practice"
        if high < -3 and high + low < -9:
            heard = IPA.get(h.sound)
    return Sound(symbol(phone), high, low, supported, agree and high < -2.5, quality, heard)


def bounded(value: float) -> int:
    return round(min(100, max(0, value)))


# Compact linear calibration from the development speakers' human accuracy
# annotations. Word and sentence ratings have different scales. See
# docs/pronunciation.md and scripts/evaluate_pronunciation.py for the split.
def word_features(sounds: list[Sound]) -> tuple[float, ...]:
    return (
        1.0,
        fmean(s.best for s in sounds),
        fmean(s.other for s in sounds),
        fmean(min(s.best, 0) for s in sounds),
        fmean(s.agreed for s in sounds),
        min(s.best for s in sounds),
    )


def sentence_features(sounds: list[Sound], heard: int) -> tuple[float, ...]:
    supported = sum(s.anchored for s in sounds)
    return 1.0, fmean(s.best for s in sounds), supported / max(len(sounds), heard)


def calibrated(features: tuple[float, ...], coefficients: tuple[float, ...]) -> int:
    return bounded(sum(x * c for x, c in zip(features, coefficients, strict=True)))


WORD_SCALE = (88.93, 0.59, 0.92, 9.39, -16.13, 1.07)
SENTENCE_SCALE = (10.12, 8.52, 34.06)


def bounds(indices: list[int], events: list[Event], offset: int, n: int) -> tuple[int, int]:
    """Clip around phone centres, limiting spill into neighbouring words and long pauses."""
    first, last = indices[0], indices[-1]
    left = events[first].start
    right = events[last].stop
    start = left - 10
    stop = right + 12
    if first > 0:
        start = max(start, (events[first - 1].stop + left) // 2 - 2)
    if last + 1 < len(events):
        stop = min(stop, (events[last + 1].start + right) // 2 + 2)
    return max(0, offset + start * STRIDE), min(n, offset + stop * STRIDE)


def unscored(word: Word, phones: tuple[str, ...]):
    return {
        "text": word.text,
        "score": None,
        "start": None,
        "stop": None,
        "phones": [{"ipa": symbol(p), "quality": "uncertain"} for p in phones],
        "focus": 0,
    }


def grade_word(
    word: Word, path: Match, sounds: list[Sound], events: list[Event], offset: int, n: int
) -> dict:
    audible = [a for a in path.indices if a is not None and events[a].sound not in {"-", "?"}]
    anchors = sum(s.anchored for s in sounds)
    if not audible or anchors < len(sounds) * 0.37 or len(audible) < len(sounds) * 0.5:
        return unscored(word, path.phones)
    start, stop = bounds(audible, events, offset, n)
    if stop - start < STRIDE:
        return unscored(word, path.phones)
    focus = min(range(len(sounds)), key=lambda i: (sounds[i].quality != "practice", sounds[i].best))
    return {
        "text": word.text,
        "score": calibrated(word_features(sounds), WORD_SCALE),
        "start": start,
        "stop": stop,
        "phones": [s.public() for s in sounds],
        "focus": focus,
    }


def observations(words: list[Word], events: list[Event], check: list[Event]):
    # Compare both encoders against the same dictionary reading so that
    # even in contractions and reductions each sound has the same index.
    path = align(words, events)
    chosen = [
        Word(word.text, (m.phones,) if m.phones else ())
        for word, m in zip(words, path, strict=True)
    ]
    other = align(chosen, check)
    for m, alt in zip(path, other, strict=True):
        sounds = [
            assess_phone(
                m.phones, i, None if a is None else events[a], None if b is None else check[b]
            )
            for i, (a, b) in enumerate(zip(m.indices, alt.indices, strict=True))
        ]
        yield m, sounds


def report(words: list[Word], events: list[Event], check: list[Event], offset: int, n: int):
    matched = list(observations(words, events, check))
    result = [
        grade_word(w, m, sounds, events, offset, n)
        for w, (m, sounds) in zip(words, matched, strict=True)
    ]
    sounds = [s for _, items in matched for s in items]
    heard = max(len(events), len(check))
    reason = ""
    score = None
    if not sounds:
        reason = "这句里没有可查到读音的英文单词。请试试日常英语短句。"
    elif (
        not events
        or not check
        or not any(item["score"] is not None for item in result)
        or sum(s.anchored for s in sounds) < 0.46 * max(len(sounds), heard)
    ):
        reason = "能和参考句对上的声音太少，暂不评分。请听示范后再试一次。"
    elif len(words) == 1:
        score = result[0]["score"]
    else:
        score = calibrated(sentence_features(sounds, heard), SENTENCE_SCALE)
    if reason:
        # Don't show individual corrections for unrelated or unreliable audio.
        result = [unscored(w, m.phones) for w, (m, _) in zip(words, matched, strict=True)]
    return {"score": score, "reason": reason, "words": result}


class Assessor:
    def __init__(self):
        self.recognizer = Recognizer()

    def assess(self, pcm: bytes, text: str):
        words = parse_words(text)
        if len(words) > 140 or sum(len(w.variants[0]) for w in words if w.variants) > 520:
            raise NoSpeech("句子太长，请分成几句再练。")
        primary, secondary, offset = self.recognizer.recognize(pcm)
        result = report(words, primary, secondary, offset, len(pcm) // 2)
        refine_cuts(result["words"], pcm)
        return result
