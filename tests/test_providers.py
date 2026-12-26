"""Protocol fixtures. The transport is replaced before any request leaves this process."""

import base64
import io
import json
import stat
import wave
from threading import Event

import httpx
import pytest
from pydantic import ValidationError

from app import cloud_voice, transport
from app.cloud_coach import ApiCoach
from app.cloud_voice import standard_audio, synthesize, transcribe, wrap_pcm
from app.coach import ROOT, Request
from app.services import (
    KINDS,
    PROVIDERS,
    Changes,
    Endpoint,
    Keychain,
    Route,
    ServiceError,
    ServiceStore,
)
from app.transport import chat_tokens

KEY = "fixture-key-dont-persist"
SAMPLE = (ROOT / "app" / "voice-check.pcm").read_bytes()
REPLY = """EN: What size would you like?
ZH: 您想要多大杯？
HINT: They want a small cup.
CN: 他们要小杯。
GOALS: Y N N
BETTER: I want a latte.
NOTE: 主语 I 后用 want。"""


def preset(p, kind):
    spec = PROVIDERS[p]
    return Route(
        provider=p,
        base=spec["base"],
        model=spec[kind],
        voice=spec.get("voice", "") if kind == "speak" else "",
    )


@pytest.fixture()
def capture(monkeypatch):
    monkeypatch.delenv("SPEAKROOM_TEST", raising=False)
    requests = []
    replies = []
    original = httpx.Client

    def handle(request):
        requests.append(request)
        return replies.pop(0)

    monkeypatch.setattr(
        transport.httpx,
        "Client",
        lambda **kwargs: original(**kwargs, transport=httpx.MockTransport(handle)),
    )
    return requests, replies


class FakeVault(Keychain):
    def __init__(self):
        self.storage = {}

    def set(self, account, value):
        self.storage[account] = value

    def get(self, account):
        return self.storage.get(account, "")

    def delete(self, account):
        self.storage.pop(account, None)


def test_keychain_reuse_revision_and_removal(tmp_path):
    path = tmp_path / "providers.json"
    vault = FakeVault()
    config = ServiceStore(path, vault)
    first = config.version
    endpoint = Endpoint(provider="openai", base=PROVIDERS["openai"]["base"])
    update = Changes.model_validate(
        {
            "routes": {kind: preset("openai", kind) for kind in KINDS},
            "keys": [{**endpoint.model_dump(), "value": KEY}],
        }
    )
    payload = config.update(update, first)
    assert KEY not in json.dumps(payload) and KEY not in path.read_text()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert len(vault.storage) == 1 and len(payload["saved"]) == 1
    with pytest.raises(ServiceError, match="刷新"):
        config.connection("listen", first)
    restored = ServiceStore(path, vault)
    for kind in KINDS:
        assert restored.connection(kind, restored.version)[1] == KEY
    profile = restored.forget(endpoint, restored.version)
    assert not vault.storage and not profile["saved"]
    assert all(route["provider"] == "local" for route in profile["routes"].values())


def test_temporary_keys_expire_and_are_never_reused_for_a_new_host(tmp_path):
    path = tmp_path / "services.json"
    vault = FakeVault()
    config = ServiceStore(path, vault)
    base = "https://example.test/v1"
    entry = {"provider": "custom", "base": base}
    changes = Changes.model_validate(
        {
            "routes": {"chat": {**entry, "model": "hello"}},
            "keys": [{**entry, "value": KEY, "remember": False}],
        }
    )
    config.update(changes, config.version)
    assert config.connection("chat", config.version)[1] == KEY and not vault.storage
    assert KEY not in path.read_text()
    changes2 = Changes.model_validate(
        {"routes": {"chat": {**entry, "base": "https://other.test/v1", "model": "hello"}}}
    )
    with pytest.raises(ServiceError, match="填写"):
        config.update(changes2, config.version)
    restored = ServiceStore(path, vault)
    assert restored.public()["missing"] == ["chat"]
    with pytest.raises(ServiceError, match="填写"):
        restored.connection("chat", restored.version)


@pytest.mark.parametrize(
    ("kind", "url"),
    [
        ("openai", "https://other.example/v1"),
        ("qwen", "https://dashscope.aliyuncs.com.example"),
        ("custom", "http://example.test/v1"),
        ("custom", "https://user:pass@example.test/v1"),
        ("custom", "https://example.test/v1?api_key=secret"),
        ("custom", "https://example.test/../v1"),
        ("custom", "file:///etc/irrelevant"),
    ],
)
def test_endpoint_validation(kind, url):
    with pytest.raises(ValidationError):
        Endpoint(provider=kind, base=url)


@pytest.mark.parametrize("provider", ["openai", "groq", "elevenlabs", "deepgram", "qwen", "custom"])
def test_speech_input_adapters(capture, provider):
    requests, replies = capture
    text = "This is my practice sentence."
    body = {"text": text}
    if provider == "deepgram":
        body = {"results": {"channels": [{"alternatives": [{"transcript": text}]}]}}
    elif provider == "qwen":
        body = {"choices": [{"message": {"content": text}}]}
    replies.append(httpx.Response(200, json=body))
    route = (
        preset(provider, "listen")
        if provider != "custom"
        else Route(provider="custom", base="https://custom.test/v1", model="speech")
    )
    result = transcribe(route, KEY, SAMPLE)
    assert result["text"] == text and result["seconds"] > 0
    req = requests[0]
    if provider == "deepgram":
        assert req.url.path.endswith("/listen") and req.content.startswith(b"RIFF")
        assert req.headers["Authorization"] == "Token " + KEY
    elif provider == "qwen":
        src = json.loads(req.content)["messages"][0]["content"][0]
        assert src["input_audio"]["data"].startswith("data:audio/wav;base64,UklG")
    elif provider == "elevenlabs":
        assert req.url.path.endswith("/speech-to-text") and b"scribe_v2" in req.content
        assert req.headers["xi-api-key"] == KEY
    else:
        assert req.url.path.endswith("/audio/transcriptions") and b"practice.wav" in req.content
        assert b"RIFF" in req.content and req.headers["Authorization"] == "Bearer " + KEY


def stream(lines):
    data = "".join("data: " + json.dumps(event, ensure_ascii=False) + "\n\n" for event in lines)
    return httpx.Response(
        200,
        content=(data + "data: [DONE]\n\n").encode(),
        headers={"Content-Type": "text/event-stream"},
    )


@pytest.mark.parametrize("provider", ["openai", "groq", "deepseek", "qwen", "gemini", "anthropic"])
def test_streamed_cloud_coaching_and_goal_checks(capture, provider):
    requests, replies = capture
    fragments = [REPLY[:8], REPLY[8:34], REPLY[34:]]
    if provider == "anthropic":
        replies.append(
            stream(
                [
                    {"type": "content_block_delta", "delta": {"type": "text_delta", "text": s}}
                    for s in fragments
                ]
            )
        )
    else:
        replies.append(stream([{"choices": [{"delta": {"content": s}}]} for s in fragments]))
    events = []
    route = preset(provider, "chat")
    teacher = ApiCoach(route, KEY)
    result = teacher.respond(
        Request(scene="cafe", level="easy", text="I wants a latte."), events.append, Event()
    )
    assert result["en"] == events[0]["speaking"] == "What size would you like?"
    assert result["completed"] == [1] and result["better"] == "I want a latte."
    assert result["hint"] == "A medium one, please."
    assert len(requests) == 1
    request = requests[0]
    payload = json.loads(request.content)
    assert payload["model"] == route.model and payload["stream"] is True
    assert KEY not in request.url.path and KEY not in request.content.decode()
    if provider == "anthropic":
        assert request.headers["x-api-key"] == KEY and payload["system"]
        assert request.url.path.endswith("/messages")
    else:
        assert request.url.path.endswith("/chat/completions")
        assert request.headers["Authorization"] == "Bearer " + KEY


def test_provider_failure_never_leaks_upstream_details(capture):
    req, replies = capture
    replies.append(httpx.Response(401, json={"error": {"message": "Unknown key " + KEY}}))
    with pytest.raises(ServiceError) as exc:
        list(chat_tokens(preset("openai", "chat"), KEY, [], Event()))
    assert len(req) == 1 and KEY not in str(exc.value) and "401" in str(exc.value)


@pytest.mark.parametrize("provider", ["deepgram", "elevenlabs", "custom", "qwen"])
def test_voice_services_produce_mono_wav(capture, provider):
    req, replies = capture
    if provider == "qwen":
        replies.append(
            stream(
                [
                    {"output": {"audio": {"data": base64.b64encode(SAMPLE).decode()}}},
                    {"output": {"audio": {"data": "", "url": "https://unused.test"}}},
                ]
            )
        )
    else:
        replies.append(httpx.Response(200, content=wrap_pcm(SAMPLE)))
    route = (
        preset(provider, "speak")
        if provider != "custom"
        else Route(provider="custom", base="https://custom.test/v1", model="speech", voice="hope")
    )
    result = synthesize(route, KEY, "Hello!", 0.85)
    with wave.open(io.BytesIO(result), "rb") as f:
        assert f.getframerate() == 24000 and f.getnchannels() == 1
        assert f.getnframes() > len(SAMPLE) // 2
    assert len(req) == 1 and b"Hello!" in req[0].content
    if provider == "elevenlabs":
        assert route.voice in req[0].url.path and req[0].headers["xi-api-key"] == KEY
    if provider == "qwen":
        assert req[0].headers["X-DashScope-SSE"] == "enable"
    if provider == "custom":
        assert json.loads(req[0].content)["voice"] == route.voice


def test_realtime_audio_output_only(monkeypatch):
    monkeypatch.delenv("SPEAKROOM_TEST", raising=False)
    messages = iter(
        [
            {"type": "session.created"},
            {"type": "response.output_audio.delta", "delta": base64.b64encode(SAMPLE).decode()},
            {"type": "response.done", "response": {"status": "completed"}},
        ]
    )
    sent = []

    class WS:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def recv(self, timeout):
            return json.dumps(next(messages))

        def send(self, text):
            sent.append(json.loads(text))

    def connect(url, **kwargs):
        assert url.startswith("wss://api.openai.com/v1/realtime?")
        assert kwargs["additional_headers"]["Authorization"] == "Bearer " + KEY
        return WS()

    monkeypatch.setattr(cloud_voice, "connect", connect)
    assert synthesize(preset("openai", "speak"), KEY, "How are you?", 1).startswith(b"RIFF")
    assert len(sent) == 1 and sent[0]["type"] == "response.create"
    assert sent[0]["response"]["input"][0]["content"] == [
        {"type": "input_text", "text": "How are you?"}
    ]


def test_invalid_audio_and_decoder():
    with pytest.raises(ServiceError):
        standard_audio(b'{"error":"unexpected format"}', 1)
    with pytest.raises(ServiceError):
        standard_audio(b"RIFFdataWAVE", 1)


def test_anthropic_probe_does_not_drop_the_only_user_message(capture):
    req, replies = capture
    replies.append(
        httpx.Response(200, json={"type": "message", "content": [{"type": "text", "text": "Hi!"}]})
    )
    user = [{"role": "user", "content": "Greet me"}]
    assert "".join(chat_tokens(preset("anthropic", "chat"), KEY, user, Event())) == "Hi!"
    data = json.loads(req[0].content)
    assert data["messages"] == user and "system" not in data


@pytest.mark.parametrize("name", [".", "..", "abc/def", "x?token"])
def test_voice_id_is_a_single_segment(name):
    with pytest.raises(ValueError):
        preset("elevenlabs", "speak").model_copy(update={"voice": name}).validate_kind("speak")


def test_provider_selection_is_all_or_nothing_on_vault_failure(tmp_path):
    class Denied(FakeVault):
        def set(self, account, value):
            raise OSError("vault locked")

    path = tmp_path / "settings.json"
    store = ServiceStore(path, Denied())
    snapshot = store.public()
    route = preset("openai", "chat")
    changes = Changes.model_validate(
        {
            "routes": {"chat": route},
            "keys": [{"provider": route.provider, "base": route.base, "value": KEY}],
        }
    )
    with pytest.raises(ServiceError, match="钥匙串"):
        store.update(changes, store.version)
    assert store.public() == snapshot
    assert not path.exists()


def test_partial_vault_failure_rolls_back_an_earlier_update(tmp_path):
    class RefuseSecond(FakeVault):
        def set(self, account, value):
            if account.startswith("deepgram"):
                raise OSError("permission denied")
            super().set(account, value)

    path = tmp_path / "settings.json"
    vault = RefuseSecond()
    store = ServiceStore(path, vault)
    chat = preset("openai", "chat")
    stt = preset("deepgram", "listen")
    initial = Changes.model_validate(
        {
            "routes": {"chat": chat},
            "keys": [{"provider": chat.provider, "base": chat.base, "value": "previous"}],
        }
    )
    snapshot = store.update(initial, store.version)
    updates = Changes.model_validate(
        {
            "routes": {"chat": chat, "listen": stt},
            "keys": [{"provider": r.provider, "base": r.base, "value": KEY} for r in (chat, stt)],
        }
    )
    with pytest.raises(ServiceError, match="钥匙串"):
        store.update(updates, store.version)
    assert store.public() == snapshot
    assert vault.storage == {chat.account: "previous"}


def test_saved_key_is_restored_if_deletion_cannot_update_disk(tmp_path, monkeypatch):
    store = ServiceStore(tmp_path / "settings.json", FakeVault())
    route = preset("openai", "chat")
    cred = {"provider": route.provider, "base": route.base}
    before = store.update(
        Changes.model_validate({"routes": {"chat": route}, "keys": [{**cred, "value": KEY}]}),
        store.version,
    )

    def lost_disk(_):
        raise ServiceError("no disk")

    monkeypatch.setattr(store, "_commit", lost_disk)
    with pytest.raises(ServiceError):
        store.forget(Endpoint(**cred), store.version)
    assert store.public() == before
    assert store.connection("chat", store.version)[1] == KEY


def test_mp3_voice_output_can_be_slowed_and_replayed():
    import av
    import numpy as np

    buf = io.BytesIO()
    with av.open(buf, "w", format="mp3") as output:
        stream = output.add_stream("mp3", rate=16000)
        stream.layout = "mono"
        frame = av.AudioFrame.from_ndarray(
            np.frombuffer(SAMPLE, dtype="int16")[None, :], format="s16", layout="mono"
        )
        frame.sample_rate = 16000
        for packet in stream.encode(frame):
            output.mux(packet)
        for packet in stream.encode(None):
            output.mux(packet)
    lengths = []
    for speed in (0.7, 1, 1.3):
        data = standard_audio(buf.getvalue(), speed)
        with wave.open(io.BytesIO(data), "rb") as f:
            assert f.getframerate() == 24000
            lengths.append(f.getnframes())
    assert lengths[0] > lengths[1] > lengths[2]
