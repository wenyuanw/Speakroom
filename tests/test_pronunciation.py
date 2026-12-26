"""Small, deterministic checks for the local scoring path, without model downloads."""

from types import SimpleNamespace

import numpy as np
import pytest

from app import acoustic, phonetics
from app.acoustic import STRIDE, PhoneEvents, infer, refine_cuts, samples
from app.alignment import Event, align, allowed
from app.engine import RATE, NoSpeech
from app.phonetics import parse_words, symbol
from app.pronunciation import Assessor, assess_phone, report
from scripts import models


def heard(phones):
    return [
        Event(7 + 5 * i, 9 + 5 * i, token, False, {token: 0.998})
        for i, token in enumerate(phones.split())
    ]


def score(text, first, second=None):
    return report(
        parse_words(text), heard(first), heard(first if second is None else second), -1600, 32000
    )


def test_english_reference_keeps_unknown_positions_and_alternatives():
    words = parse_words("I’d like a latte, read that. Zqqwszz’s 12:30!")
    assert [w.text for w in words] == [
        "I'd",
        "like",
        "a",
        "latte",
        "read",
        "that",
        "Zqqwszz's",
        "12:30",
    ]
    assert words[0].variants == (("AY1", "D"),)
    assert ("DH", "AH0", "T") in words[5].variants
    assert not any(w.variants for w in words[-2:])
    assert align(words[4:5], heard("R IY D"))[0].phones == ("R", "IY1", "D")
    assert align(words[4:5], heard("R EH D"))[0].phones == ("R", "EH1", "D")
    assert [symbol(p) for p in ["AH0", "AH1", "ER0", "ER1", "TH", "DH"]] == [
        "ə",
        "ʌ",
        "ɚ",
        "ɝ",
        "θ",
        "ð",
    ]


def test_possessive_form_does_not_change_the_dictionary(monkeypatch):
    original = {"cat": [["K", "AE1", "T"]], "dog": [["D", "AO1", "G"]], "bus": [["B", "AH1", "S"]]}
    monkeypatch.setattr(phonetics, "dictionary", lambda: original)
    cat, dog, bus = parse_words("cat's dog's bus's")
    assert cat.variants[0][-1] == "S" and dog.variants[0][-1] == "Z"
    assert bus.variants[0][-2:] == ("IH0", "Z")
    assert original["bus"] == [["B", "AH1", "S"]]


def test_common_reductions_are_not_hard_errors():
    assert allowed(("W", "AO1", "T", "ER0"), 2) == {"T", "D"}
    assert allowed(("T", "EY1"), 0) == {"T"}
    assert allowed(("AH0",), 0) == {"IH", "AH"}
    assert allowed(("AA1",), 0) == {"AA", "AO"}
    competitor = heard("UW")[0]
    weak = assess_phone(("AH0",), 0, competitor, competitor)
    assert weak.quality == "uncertain" and not weak.heard


def test_ctc_repeats_blanks_distortion_and_stress_pooling():
    vocab = {" ": 0, "TH": 1, "IY0": 2, "IY1": 3, "TH*": 4, "<DEL>": 5, "[PAD]": 6, "<unk>": 7}
    decoder = PhoneEvents(vocab, 6)
    top = [6, 1, 1, 6, 1, 0, 3, 4, 5, 7, 6]
    logits = np.zeros((len(top), len(vocab)), dtype=np.float32)
    logits[np.arange(len(top)), top] = 14
    logits[6, 2] = 13.99
    events = decoder.decode(logits)
    assert [(e.start, e.stop, e.sound) for e in events] == [
        (1, 3, "TH"),
        (4, 5, "TH"),
        (6, 7, "IY"),
        (7, 8, "TH"),
        (8, 9, "-"),
    ]
    assert events[2].probabilities["IY"] > 0.999
    assert events[3].distorted and events[3].probabilities["TH"] < 0.001
    assert decoder.decode(logits[:1]) == []


def test_confident_contrast_is_localised_and_lowers_word_score():
    good = score("three", "TH R IY")
    different = score("three", "F R IY")
    word = different["words"][0]
    assert good["score"] > different["score"] == word["score"] > 0
    assert word["focus"] == 0
    assert word["phones"][0] == {"ipa": "θ", "heard": "f", "quality": "practice"}
    assert all(p["quality"] == "clear" for p in word["phones"][1:])
    assert 0 <= word["start"] < word["stop"] <= 32000


@pytest.mark.parametrize("other", ["TH R IY", "S R IY", "R IY"])
def test_disagreement_never_names_a_competing_sound(other):
    result = score("three", "F R IY", other)
    assert result["score"] is not None
    assert all(
        p["quality"] != "practice" and "heard" not in p for p in result["words"][0]["phones"]
    )


def test_unspoken_word_does_not_take_the_next_words_audio():
    result = score("three red ships", "TH R IY SH IH P S")
    first, missed, last = result["words"]
    assert result["score"] is not None
    assert missed["score"] is None and missed["start"] is None and missed["stop"] is None
    assert first["start"] < last["start"] and first["stop"] < last["stop"]
    assert all(p["quality"] == "clear" for p in last["phones"])


@pytest.mark.parametrize(
    "text,first,check",
    [
        ("three", "", ""),
        ("three", "TH R IY", ""),
        ("three", "S AE T", "S AE T"),
        ("qqzywxx", "K Y UW", "K Y UW"),
        ("123.45", "W AH N", "W AH N"),
        ("three", "TH R IY F AO R F AY V", "TH R IY F AO R F AY V"),
    ],
)
def test_no_false_precision_when_reference_or_audio_is_unusable(text, first, check):
    result = score(text, first, check)
    assert result["score"] is None and result["reason"]
    for word in result["words"]:
        assert word["start"] is None and word["stop"] is None and word["score"] is None
        assert all(p["quality"] == "uncertain" and "heard" not in p for p in word["phones"])


def test_long_take_has_overlapping_context_but_no_lost_or_repeated_frames():
    class Network:
        def get_inputs(self):
            return [SimpleNamespace(name="samples")]

        def run(self, outputs, data):
            assert outputs == ["logits"] and data["samples"].shape[1] <= 700 * STRIDE
            return [data["samples"][:, ::STRIDE, None]]

    pcm = np.arange(45 * RATE, dtype=np.float32)
    np.testing.assert_array_equal(infer(Network(), pcm).ravel(), pcm[::STRIDE])


def test_audio_cuts_stay_in_range_and_ignore_missing_words():
    pcm = np.full(10000, 5000, dtype="<i2")
    pcm[4820:5180] = 0
    left = {"start": 0, "stop": 5700, "score": 94}
    right = {"start": 4200, "stop": len(pcm), "score": 71}
    missing = {"start": None, "stop": None}
    refine_cuts([left, right, missing], pcm.tobytes())
    assert 4600 < right["start"] < left["stop"] < 5400
    assert left["score"] == 94 and right["score"] == 71
    assert left["start"] == 0 and right["stop"] == len(pcm) and missing["start"] is None


def test_trim_keeps_the_original_time_axis_and_rejects_clipping_and_steady_noise():
    t = np.arange(RATE) / RATE
    wave = (np.sin(2 * np.pi * 220 * t) * np.sin(np.pi * t) * 8000).astype("<i2")
    pcm = np.pad(wave, (RATE, RATE))
    clip, offset = samples(pcm.tobytes())
    assert 0 < offset < RATE
    assert clip.mean() == pytest.approx(0, abs=0.0001)
    assert clip.std() == pytest.approx(1, abs=0.001)
    assert np.argmax(abs(clip)) + offset == np.argmax(abs(pcm))
    with pytest.raises(NoSpeech, match="底噪"):
        samples(np.random.default_rng(11).integers(-1600, 1600, RATE, dtype="<i2").tobytes())
    with pytest.raises(NoSpeech, match="失真"):
        samples(np.array([32767, -32768] * 6000, dtype="<i2").tobytes())


def test_invalid_weights_never_reach_inference(monkeypatch):
    monkeypatch.setattr(acoustic, "valid", lambda *_: False)
    with pytest.raises(OSError, match="damaged"):
        acoustic.Recognizer()


def test_missing_optional_models_allow_dialogue_but_fail_strict_check(monkeypatch, capsys):
    files = {"coach/main": [], "phoneme/network": []}
    attempted = []

    def ensure(name, check):
        attempted.append(name)
        if name == "phoneme/network":
            raise OSError("unavailable")

    monkeypatch.setattr(models, "FILES", files)
    monkeypatch.setattr(models, "SCORING", ["phoneme/network"])
    monkeypatch.setattr(models, "ensure", ensure)
    models.install(check=False)
    assert "其他练习仍可使用" in capsys.readouterr().out
    assert attempted == list(files)
    with pytest.raises(OSError, match="unavailable"):
        models.install(check=True)


def test_optional_scoring_never_masks_a_broken_core_install(monkeypatch):
    def ensure(name, check):
        if name.startswith("coach/"):
            raise OSError("broken core")

    monkeypatch.setattr(models, "ensure", ensure)
    with pytest.raises(OSError, match="broken core"):
        models.install(check=False)


def test_excessive_alignment_rejected_before_inference(monkeypatch):
    monkeypatch.setattr("app.pronunciation.Recognizer", lambda: None)
    with pytest.raises(NoSpeech, match="太长"):
        Assessor().assess(b"", "a " * 141)
