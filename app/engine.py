"""Local inference. MLX models stay on one worker, Kokoro runs independently on CPU."""

import copy
import io
import os
import re
import wave
from collections.abc import Callable, Iterator
from functools import lru_cache
from threading import Event

import numpy as np

from .coach import (
    DIALOGUE,
    REVIEW,
    ROOT,
    Request,
    clean,
    conversation,
    feedback,
    parse_exchange,
    review,
    short_answer_note,
)
from .goals import CUSTOM_EVALUATE, EVALUATE, QUESTIONS, activity_goals, cafe_goals, goal_prompt
from .hints import guide_hint
from .scenarios import SCENE_PROMPTS

MODELS = ROOT / "models"
RATE = 16_000
MAX_SECONDS = 45
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"


class NoSpeech(ValueError):
    pass


def clean_pcm(data: bytes) -> tuple[np.ndarray, float]:
    """Trim long edge pauses. Speech duration is an estimate, excluding quiet frames."""
    clip, talking, _ = speech_window(data)
    return clip, talking


def speech_window(data: bytes) -> tuple[np.ndarray, float, int]:
    """Also return the raw sample index of clip[0] for playing back individual words."""
    if len(data) % 2 or not (RATE // 5 <= len(data) // 2 <= MAX_SECONDS * RATE):
        raise NoSpeech("请说一小句英语，单次不超过 45 秒。")
    samples = np.frombuffer(data, dtype="<i2").astype("float32") / 32768
    samples -= np.mean(samples)
    frame = RATE // 50
    blocks = samples[: len(samples) // frame * frame].reshape(-1, frame)
    energy = np.sqrt(np.mean(blocks * blocks, axis=1))
    voiced = np.flatnonzero(energy >= max(0.003, np.percentile(energy, 98) * 0.07))
    if len(voiced) < 6:
        raise NoSpeech("没有听清声音，请靠近麦克风再说一次。")
    start = max(0, (voiced[0] - 12) * frame)
    end = (voiced[-1] + 16) * frame
    clip = samples[start:end]
    clip = np.pad(clip * min(8, 0.9 / np.max(abs(clip))), (1600, 3200))
    # Include natural short pauses within a word, exclude gaps over 300 ms.
    talking = (len(voiced) + sum(d - 1 for d in np.diff(voiced) if d <= 15)) / 50
    return clip, round(float(talking), 2), int(start) - 1600


def pcm_wave(samples: np.ndarray, rate: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        out.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return buf.getvalue()


class Voice:
    def __init__(self):
        from kokoro_onnx import Kokoro

        path = MODELS / "voice"
        self.kokoro = Kokoro(str(path / "kokoro-v1.0.onnx"), str(path / "voices-v1.0.bin"))

        self.speak = lru_cache(maxsize=24)(self._synthesize)

    def _synthesize(self, text: str, voice: str, speed: float) -> bytes:
        lang = "en-gb" if voice.startswith("b") else "en-us"
        samples, rate = self.kokoro.create(text, voice=voice, speed=speed, lang=lang)
        return pcm_wave(samples, rate)


class Listener:
    def __init__(self):
        import mlx.core as mx
        from mlx_whisper.transcribe import ModelHolder

        self.whisper = str(MODELS / "whisper")
        ModelHolder.get_model(self.whisper, mx.float16)
        mx.set_cache_limit(512 * 1024 * 1024)

    def listen(self, data: bytes) -> dict:
        import mlx_whisper

        samples, seconds = clean_pcm(data)
        result = mlx_whisper.transcribe(
            samples,
            path_or_hf_repo=self.whisper,
            language="en",
            verbose=None,
            temperature=0.0,
            condition_on_previous_text=False,
        )
        segments = [
            s["text"].strip()
            for s in result["segments"]
            if s["avg_logprob"] > -1.45
            and (s["no_speech_prob"] < 0.72 or s["avg_logprob"] > -0.45)
            and s["compression_ratio"] < 2.6
        ]
        text = " ".join(segments).strip()
        text = re.sub(r"\[[^\]]*\]|\([^)]*\)|[♪♫]", "", text).strip()
        if not re.search("[a-zA-Z]", text) or len(text) > 1200:
            raise NoSpeech("这次没听清英语，请换个安静的地方再说一次。")
        return {"text": text, "seconds": seconds}


class Teacher:
    def __init__(self, model_path=MODELS / "coach"):
        import mlx.core as mx
        from mlx_lm import load

        self.model, self.tokenizer = load(str(model_path))
        mx.set_cache_limit(512 * 1024 * 1024)
        self.prefixes = {
            "dialogue": self._prefill(DIALOGUE),
            "review": self._prefill(REVIEW),
            "goals": self._prefill(EVALUATE),
        }

    def _encode(self, messages, text):
        return self.tokenizer.apply_chat_template(
            [*messages, {"role": "user", "content": text}],
            tokenize=True,
            add_generation_prompt=True,
            enable_thinking=False,
        )

    def _prefill(self, messages):
        """Cache only the fixed instructions. Each request gets a private copy."""
        import mlx.core as mx
        from mlx_lm.models.cache import make_prompt_cache

        left, right = self._encode(messages, "a"), self._encode(messages, "Z")
        shared = next(i for i, (a, b) in enumerate(zip(left, right)) if a != b)
        prefix = left[:shared]
        cache = make_prompt_cache(self.model)
        self.model(mx.array(prefix)[None], cache=cache)
        mx.eval([layer.state for layer in cache])
        return messages, prefix, cache

    def tokens(self, task: str, text: str, cancel: Event) -> Iterator[str]:
        from mlx_lm import stream_generate
        from mlx_lm.sample_utils import make_sampler

        if task not in self.prefixes:
            self.prefixes[task] = self._prefill(
                CUSTOM_EVALUATE if task == "custom_goals" else SCENE_PROMPTS[task]
            )
        messages, prefix, cache = self.prefixes[task]
        prompt = self._encode(messages, text)
        if prompt[: len(prefix)] == prefix:
            prompt = prompt[len(prefix) :]
            cache = copy.deepcopy(cache)
        else:
            cache = None
        raw = ""
        last_key = {
            "dialogue": "CN:",
            "review": "NOTE:",
            "plan": "STEP3:",
            "present": "STEP3:",
            "opening": "ALTZH:",
            "questions": "ALTZH:",
        }.get(task, "NOTE:")
        vary = (task in {"opening", "questions"} and "DIFFERENT question" in text) or (
            task in {"plan", "present"} and "设计贴近生活的情境" not in text
        )
        for token in stream_generate(
            self.model,
            self.tokenizer,
            prompt=prompt,
            prompt_cache=cache,
            sampler=make_sampler(temp=0.55, top_p=0.85, top_k=25) if vary else None,
            max_tokens={
                "dialogue": 165,
                "review": 105,
                "goals": 8,
                "custom_goals": 8,
                "present": 360,
                "plan": 360,
                "opening": 210,
                "questions": 160,
            }[task],
        ):
            if cancel.is_set():
                return
            raw += token.text
            yield token.text
            if "\n" in token.text and last_key in raw.rsplit("\n", 1)[0]:
                return

    def respond(self, request: Request, emit: Callable[[dict], None], cancel: Event) -> dict:
        done = set(request.completed)
        if request.scene == "cafe":
            # Earlier goals, including corrections by the learner, arrive in completed.
            done.update(cafe_goals(request.text))
        elif len(done) < 3:
            if request.custom:
                task = goal_prompt([g.title for g in request.custom.goals], clean(request.text))
                check = "custom_goals"
            else:
                task = f"Line: {clean(request.text)}\n{QUESTIONS[request.scene]}"
                check = "goals"
            flags = "".join(self.tokens(check, task, cancel))
            done.update(activity_goals(request.scene, request.text, flags))
        completed = sorted(done)
        lines = self.tokens("dialogue", conversation(request, completed), cancel)
        exchange = parse_exchange(
            lines, lambda line: emit({"speaking": line, "completed": completed})
        )
        exchange["completed"] = completed
        guide_hint(request, exchange)
        emit({"exchange": exchange})
        if cancel.is_set():
            return {}
        if note := short_answer_note(request):
            return {**exchange, "better": "", "note": note}
        notes = "".join(self.tokens("review", review(request), cancel))
        return {**exchange, **feedback(request.text, notes)}
