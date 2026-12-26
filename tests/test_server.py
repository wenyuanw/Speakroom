import json

import pytest
from fastapi.testclient import TestClient

from app import server
from app.engine import clean_pcm


class StubVoice:
    def speak(self, *_):
        return b"RIFF"


class StubCoach:
    def listen(self, data):
        clean_pcm(data)
        return {"text": "An iced latte.", "seconds": 1}

    def respond(self, req, emit, cancel):
        if req.text == "Fail":
            raise ValueError("test exception containing private input")
        emit({"speaking": "Sure!", "completed": [1, 2]})
        emit({"exchange": {"en": "Sure!", "zh": "好的！"}})
        return {"en": "Sure!", "completed": [1, 2]}


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("SPEAKROOM_TEST", "1")
    monkeypatch.setattr(server, "Voice", StubVoice)
    monkeypatch.setattr(server, "Teacher", StubCoach)
    monkeypatch.setattr(server, "Listener", StubCoach)
    with TestClient(server.app, base_url="http://127.0.0.1:8756") as api:
        yield api


def test_audio_constraints(client):
    response = client.post("/api/speak", json={"text": "Sure!"})
    assert response.content == b"RIFF"
    assert response.headers["content-type"] == "audio/wav"
    assert response.headers["cache-control"] == "no-store"
    assert client.post("/api/speak", json={"text": "Test", "voice": "unknown"}).status_code == 422
    assert client.post("/api/listen", content=b"wrong format").status_code == 415
    headers = {"content-type": "application/octet-stream"}
    assert client.post("/api/listen", content=bytes(32000), headers=headers).status_code == 422
    assert client.post("/api/listen", content=bytes(1_440_002), headers=headers).status_code == 413


def test_local_requests_only(client):
    assert client.get("/api/health", headers={"host": "elsewhere.test"}).status_code == 400
    assert (
        client.post(
            "/api/speak", json={"text": "Hi"}, headers={"origin": "https://elsewhere.test"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/speak", json={"text": "Hi"}, headers={"origin": "http://127.0.0.1:8756"}
        ).status_code
        == 200
    )


def test_dialogue_stream_and_failure(client):
    payload = {"scene": "cafe", "level": "easy", "text": "An iced latte."}
    response = client.post("/api/coach", json=payload)
    assert response.status_code == 200
    assert [next(iter(json.loads(line))) for line in response.text.splitlines()] == [
        "speaking",
        "exchange",
        "result",
    ]
    failure = client.post("/api/coach", json={**payload, "text": "Fail"})
    assert "error" in failure.json()
    assert "private" not in failure.text


def test_service_errors_never_echo_keys_or_attempt_outbound_requests(client):
    headers = {"x-speakroom-version": client.get("/api/services").json()["version"]}
    secret = "synthetic-key"
    invalid = {
        "route": {"provider": "custom", "base": "https://name:key@example.test", "model": "test"},
        "kind": "chat",
        "key": secret,
    }
    response = client.post("/api/services/check", json=invalid, headers=headers)
    assert (
        response.status_code == 422
        and secret not in response.text
        and "name:key" not in response.text
    )
    valid = {
        "route": {"provider": "openai", "base": "https://api.openai.com/v1", "model": "test"},
        "kind": "chat",
        "key": secret,
    }
    failure = client.post("/api/services/check", json=valid, headers=headers)
    assert failure.status_code == 400 and secret not in failure.text
    assert client.post("/api/services", json={"routes": {}}).status_code == 409
    assert secret not in server.safe_test_message("Hello " + secret, secret)


def test_oversized_topic_rejected_before_any_model_is_used(client):
    response = client.post("/api/scenes", json={"topic": "abc" * 100, "level": "normal"})
    assert response.status_code == 422 and "abc" not in response.text


def test_cloud_dialogue_unloads_teacher_but_keeps_local_speech(client):
    initial = client.get("/api/services").json()
    config = {
        "routes": {
            "chat": {"provider": "custom", "base": "http://127.0.0.1:3999/v1", "model": "stub"}
        }
    }
    response = client.post(
        "/api/services", json=config, headers={"x-speakroom-version": initial["version"]}
    )
    assert response.status_code == 200
    assert set(server.app.state.models) == {"listen", "speak"}
    response = client.post(
        "/api/services",
        json={"routes": {}},
        headers={"x-speakroom-version": response.json()["version"]},
    )
    assert response.status_code == 200
    assert set(server.app.state.models) == {"listen", "speak", "chat"}
