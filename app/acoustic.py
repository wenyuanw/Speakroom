"""CPU-only English phone recognizer. This path never calls a language or cloud model."""

import json
from itertools import groupby, pairwise

import numpy as np

from scripts.models import FILES, SCORING, valid

from .alignment import Event
from .engine import MODELS, RATE, NoSpeech, speech_window
from .phonetics import IPA, base

STRIDE = RATE // 50  # both encoders emit one frame every 20 ms


def samples(pcm: bytes) -> tuple[np.ndarray, int]:
    clip, _, offset = speech_window(pcm)
    active = np.abs(np.frombuffer(pcm, dtype="<i2").astype(np.int32))
    if (active >= 32760).sum() > max(300, (active > 400).sum() * 0.12):
        raise NoSpeech("录音有些失真。请稍微离麦克风远一点，再读一次。")
    # Steady background noise can otherwise become confident nonsense after
    # normalization. Test the unpadded waveform, so quiet edge padding can't help.
    unpadded = clip[1600:-3200]
    frames = unpadded[: len(unpadded) // STRIDE * STRIDE].reshape(-1, STRIDE)
    rms = np.sqrt(np.mean(np.square(frames), axis=1))
    if np.percentile(rms, 90) < 1.45 * np.percentile(rms, 10):
        raise NoSpeech("声音里有持续的底噪。请换个安静的地方再试一次。")
    clip -= clip.mean()
    clip /= clip.std() + 1e-7
    return clip, offset


def refine_cuts(words: list[dict], pcm: bytes) -> None:
    """Nudge overlapping word cuts to a nearby dip in the original waveform.

    Phone emissions are brief peaks within sounds, not sample-accurate word
    boundaries. A short search keeps coarticulation without the adjacent
    vowel. Do not change the audio used by the recognizers or the scores.
    """
    if len(words) < 2:
        return
    power = np.frombuffer(pcm, dtype="<i2").astype(np.float64) ** 2
    integral = np.concatenate(([0.0], np.cumsum(power)))
    for left, right in pairwise(words):
        if left["stop"] is None or right["start"] is None or left["stop"] <= right["start"]:
            continue
        # Search ±60 ms around the estimated frame centre using 15 ms RMS.
        center = (left["stop"] + right["start"] + STRIDE) // 2
        lo = max(left["start"] + STRIDE * 3, center - STRIDE * 3)
        hi = min(right["stop"] - STRIDE * 3, center + STRIDE * 3)
        if hi <= lo:
            continue
        ticks = np.arange(lo, hi, 40)
        local = (integral[ticks + 120] - integral[ticks - 120]) / 240
        penalty = 2 * ((ticks - center) / (3 * STRIDE)) ** 2
        cut = int(ticks[np.argmin(np.log(local + 100) + penalty)])
        left["stop"] = cut + 160
        right["start"] = cut - 160


def infer(model, clip: np.ndarray) -> np.ndarray:
    # Bound transformer attention memory even on the longest allowed recording.
    # Chunk on frame boundaries. Let each core see 1 s of surrounding context,
    # then drop that overlap rather than scoring any piece of speech twice.
    step = STRIDE * 600
    context = STRIDE * 50
    name = model.get_inputs()[0].name
    chunks = []
    for start in range(0, len(clip), step):
        left = max(start - context, 0)
        local = clip[left : start + step + context]
        logits = model.run(["logits"], {name: local[None]})[0][0]
        trim = (start - left) // STRIDE
        chunks.append(logits[trim : trim + step // STRIDE])
    return np.concatenate(chunks)


class Recognizer:
    def __init__(self):
        import onnxruntime as ort

        # Standalone server runs can bypass the installer. Never load a failed
        # or partial optional update, and never attempt to download here.
        if not all(valid(MODELS / name, *FILES[name]) for name in SCORING):
            raise OSError("Pronunciation files missing or damaged")
        settings = ort.SessionOptions()
        settings.intra_op_num_threads = 4
        settings.inter_op_num_threads = 1
        settings.add_session_config_entry("session.intra_op.allow_spinning", "0")
        settings.enable_cpu_mem_arena = False
        self.networks = [
            ort.InferenceSession(str(MODELS / item), settings, providers=["CPUExecutionProvider"])
            for item in ("phoneme/hubert_phoneme_int8.onnx", "pronunciation/model.int8.onnx")
        ]
        self.decoders = decoders()

    def recognize(self, pcm: bytes) -> tuple[list[Event], list[Event], int]:
        clip, offset = samples(pcm)
        first, second = (
            decoder.decode(infer(network, clip))
            for decoder, network in zip(self.decoders, self.networks, strict=True)
        )
        return first, second, offset


def decoders():
    out = []
    for group in ("arpabet", "pronunciation"):
        vocab = json.loads((MODELS / group / "vocab.json").read_text())
        out.append(PhoneEvents(vocab, vocab["[PAD]"]))
    return out


class PhoneEvents:
    """Collapse CTC repeats, retaining timing and alternative phone probabilities."""

    def __init__(self, vocab: dict[str, int], blank: int):
        self.names = {idx: token for token, idx in vocab.items()}
        self.blank = blank
        self.boundary = vocab.get(" ", blank)
        self.families = {p: [idx for token, idx in vocab.items() if base(token) == p] for p in IPA}

    def decode(self, logits: np.ndarray) -> list[Event]:
        # Group by actual token ID before folding stress. Identical sounds on
        # opposite sides of a blank are separate events in CTC.
        top = logits.argmax(axis=1)
        groups = []
        at = 0
        for idx, group in groupby(top):
            end = at + sum(1 for _ in group)
            name = self.names.get(idx, "")
            if (
                idx != self.blank
                and name
                and not name.startswith(("<unk>", "[UNK]"))
                and name != " "
            ):
                stem = base(name.rstrip("*"))
                if stem not in IPA:
                    stem = "?" if "<DEL>" not in name else "-"
                groups.append((at, end, stem, name.endswith("*")))
            at = end
        if not groups:
            return []
        # Average the posterior within each event, combining lexical stress
        # variants by addition. Distortion and deletion compete with every
        # clean phone. Exclude the CTC blank and boundary from this comparison.
        centered = logits - logits.max(axis=1, keepdims=True)
        p = np.exp(centered)
        p[:, [self.blank, self.boundary]] = 0
        p /= np.maximum(1e-10, p.sum(axis=1, keepdims=True))
        pooled = np.stack([p[start:end].mean(axis=0) for start, end, _, _ in groups])
        columns = {k: pooled[:, ids].sum(axis=1) for k, ids in self.families.items()}
        return [
            Event(
                start, end, sound, distorted, {k: float(values[i]) for k, values in columns.items()}
            )
            for i, (start, end, sound, distorted) in enumerate(groups)
        ]
