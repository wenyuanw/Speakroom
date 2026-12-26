import io
import wave

import numpy as np
import pytest

from app.engine import MAX_SECONDS, RATE, NoSpeech, clean_pcm, pcm_wave


@pytest.mark.parametrize(
    "invalid",
    [
        b"",
        b"x" * 101,
        bytes(RATE * 2),
        bytes((MAX_SECONDS * RATE + 1) * 2),
        bytes([12, 2]) * RATE,
    ],
    ids=["empty", "odd", "silent", "too-long", "dc-offset"],
)
def test_rejects_invalid_or_silent_audio(invalid):
    with pytest.raises(NoSpeech):
        clean_pcm(invalid)


def test_excludes_waiting_and_long_pauses():
    window = (np.sin(2 * np.pi * 212 * np.arange(RATE) / RATE) * 4000).astype("<i2").tobytes()
    silence = bytes(2 * RATE)
    clip, seconds = clean_pcm(silence + window + silence + window + silence)
    assert seconds == pytest.approx(2, abs=0.04)
    assert 3 * RATE < len(clip) < 4 * RATE
    assert np.max(abs(clip)) <= 1


def test_wave_is_mono_s16():
    data = pcm_wave(np.array([-3.0, 0.25, 1.5]), 24000)
    with wave.open(io.BytesIO(data)) as f:
        assert (f.getnchannels(), f.getsampwidth(), f.getframerate()) == (1, 2, 24000)
        samples = np.frombuffer(f.readframes(3), dtype="<i2")
        assert list(samples) == [-32767, 8191, 32767]
