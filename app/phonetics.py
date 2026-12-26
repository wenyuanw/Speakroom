"""Reference phone sequences for short English utterances. No grapheme guessing."""

import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache

import cmudict

# Broad American IPA, including two unstressed vowel symbols for the learner.
# The acoustic recognizer scores the phone family, not lexical stress.
IPA = {
    "AA": "ɑ",
    "AE": "æ",
    "AH": "ʌ",
    "AO": "ɔ",
    "AW": "aʊ",
    "AY": "aɪ",
    "B": "b",
    "CH": "tʃ",
    "D": "d",
    "DH": "ð",
    "EH": "ɛ",
    "ER": "ɝ",
    "EY": "eɪ",
    "F": "f",
    "G": "ɡ",
    "HH": "h",
    "IH": "ɪ",
    "IY": "i",
    "JH": "dʒ",
    "K": "k",
    "L": "l",
    "M": "m",
    "N": "n",
    "NG": "ŋ",
    "OW": "oʊ",
    "OY": "ɔɪ",
    "P": "p",
    "R": "ɹ",
    "S": "s",
    "SH": "ʃ",
    "T": "t",
    "TH": "θ",
    "UH": "ʊ",
    "UW": "u",
    "V": "v",
    "W": "w",
    "Y": "j",
    "Z": "z",
    "ZH": "ʒ",
}
VOWELS = frozenset(
    ["AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY", "IH", "IY", "OW", "OY", "UH", "UW"]
)
# Additional readings for common connected forms, plus a few café words.
EXTRA = {
    "and": ["AH0 N", "N"],
    "of": ["AH0 V", "AH0"],
    "you": ["Y AH0"],
    "your": ["Y ER0"],
    "her": ["ER0"],
    "them": ["AH0 M"],
    "that": ["DH AH0 T"],
    "at": ["AH0 T"],
    "was": ["W AH0 Z"],
    "from": ["F R AH0 M"],
    "have": ["AH0 V"],
    "matcha": ["M AA1 CH AH0", "M AE1 CH AH0"],
    "vegan": ["V IY1 G AH0 N"],
    "latte": ["L AE1 T EY2"],
    "can't": ["K AA1 N T"],
    "cappuccino": ["K AE2 P AH0 CH IY1 N OW0"],
}


def base(phone: str) -> str:
    return phone.rstrip("012")


def symbol(phone: str) -> str:
    if phone == "AH0":
        return "ə"
    if phone == "ER0":
        return "ɚ"
    return IPA[base(phone)]


@dataclass(frozen=True)
class Word:
    text: str
    variants: tuple[tuple[str, ...], ...]


@lru_cache(maxsize=1)
def dictionary() -> dict[str, list[list[str]]]:
    return cmudict.dict()


def readings(token: str) -> tuple[tuple[str, ...], ...]:
    key = unicodedata.normalize("NFKD", token).encode("ascii", "ignore").decode().lower()
    variants = [*dictionary().get(key, []), *(s.split() for s in EXTRA.get(key, []))]
    # Some possessives are absent from CMUdict. Use the regular English suffix
    # only when the base word is known. Otherwise keep the word unscored.
    if not variants and key.endswith("'s"):
        for stem in dictionary().get(key[:-2], []):
            last = base(stem[-1])
            if last in {"CH", "JH", "S", "SH", "Z", "ZH"}:
                suffix = ["IH0", "Z"]
            elif last in {"P", "T", "K", "F", "TH"}:
                suffix = ["S"]
            else:
                suffix = ["Z"]
            variants.append(stem + suffix)
    unique = {}
    for phones in variants:
        signature = tuple(map(base, phones))
        if phones and all(p in IPA for p in signature):
            unique.setdefault(signature, tuple(phones))
    return tuple(unique.values())


def parse_words(text: str) -> list[Word]:
    tokens = re.findall(
        r"[A-Za-zÀ-ÖØ-öø-ÿ]+(?:'[A-Za-z]+)*|[0-9]+(?:[.:][0-9]+)*", text.replace("’", "'")
    )
    return [Word(token, readings(token) if token[0].isalpha() else ()) for token in tokens]
