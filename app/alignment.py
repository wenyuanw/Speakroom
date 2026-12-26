"""Monotonic alignment of the learner's decoded sound events to a pronunciation lattice."""

from dataclasses import dataclass

import numpy as np

from .phonetics import VOWELS, Word, base


@dataclass(frozen=True)
class Event:
    start: int  # Inclusive frame index
    stop: int  # Exclusive frame index
    sound: str
    distorted: bool
    probabilities: dict[str, float]


@dataclass(frozen=True)
class Match:
    # One entry per phone in the selected dictionary reading. Gaps are real
    # alignment outcomes; never assign the next word's frames to a missed sound.
    phones: tuple[str, ...]
    indices: tuple[int | None, ...]


def allowed(phones: tuple[str, ...], i: int) -> set[str]:
    """Do not flag common variants as errors. No attempt to judge the speaker's accent."""
    phone = base(phones[i])
    choices = {phone}
    if phone in {"AA", "AO"}:
        choices.update({"AA", "AO"})
    elif phones[i] in {"IH0", "AH0"}:
        choices.update({"IH", "AH"})
    elif (
        phone in {"T", "D"}
        and i > 0
        and i + 1 < len(phones)
        and base(phones[i - 1]) in VOWELS
        and phones[i + 1].endswith("0")
    ):
        choices.update({"D", "T"})
    return choices


def substitutions(phones: tuple[str, ...], i: int, events: list[Event]) -> np.ndarray:
    choices = allowed(phones, i)
    vowel = base(phones[i]) in VOWELS
    costs = []
    for e in events:
        if e.sound in choices:
            costs.append(0.06 if e.distorted else 0.0)
        elif e.sound == "-":
            costs.append(0.6)
        else:
            mass = sum(e.probabilities.get(p, 0) for p in choices)
            # A competing vowel is a more plausible substitution for a vowel
            # than an unrelated consonant when deciding where a gap belongs.
            penalty = 1.07 if (e.sound in VOWELS) == vowel else 1.32
            costs.append(penalty * (1 - min(1, mass)))
    return np.asarray(costs)


def align(words: list[Word], events: list[Event]) -> list[Match]:
    """Edit alignment with dictionary alternatives branching at each word.

    Each row holds the cost of matching a reference prefix to 0..N heard
    phones. Prefix minima account for arbitrary insertions in linear time.
    Save the winning branch at every word boundary for exact backtracking.
    """
    n = len(events)
    inserts = np.arange(n + 1, dtype=np.float64) * 0.85
    frontier = inserts.copy()
    trace = []
    for word in words:
        if not word.variants:
            trace.append(None)
            continue
        ends, paths = [], []
        for phones in word.variants:
            row = frontier
            path = []
            for i in range(len(phones)):
                replace = np.empty_like(row)
                replace[0] = np.inf
                replace[1:] = row[:-1] + substitutions(phones, i, events)
                skip = row + 0.9
                step = np.minimum(skip, replace)
                row = np.minimum.accumulate(step - inserts) + inserts
                # 0 = skip reference, 1 = match/substitute, 2 = skip audio.
                path.append(np.where(row < step - 1e-8, 2, (replace <= skip).astype(np.int8)))
            paths.append(path)
            ends.append(row)
        trace.append((np.argmin(ends, axis=0), paths))
        frontier = np.min(ends, axis=0)
    out = []
    j = n
    for word, saved in zip(reversed(words), reversed(trace), strict=True):
        if saved is None:
            out.append(Match((), ()))
            continue
        winners, paths = saved
        branch = winners[j]
        indices: list[int | None] = []
        for moves in reversed(paths[branch]):
            while j and moves[j] == 2:
                j -= 1
            if j and moves[j] == 1:
                j -= 1
                indices.append(j)
            else:
                indices.append(None)
        out.append(Match(word.variants[branch], tuple(reversed(indices))))
    return list(reversed(out))
