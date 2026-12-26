"""Bounded HTTP and event-stream transport shared by speech and language models."""

import json
import os
import time
from collections.abc import Iterator
from contextlib import contextmanager
from threading import Event
from urllib.parse import urlsplit

import httpx

from .services import LOOPBACK, PROVIDERS, Route, ServiceError

MAX_RESPONSE = 10 * 1024**2


def auth(route: Route, key: str) -> dict[str, str]:
    if not key:
        return {}
    if route.provider == "elevenlabs":
        return {"xi-api-key": key}
    if route.provider == "deepgram":
        return {"Authorization": "Token " + key}
    if route.provider == "anthropic":
        return {"x-api-key": key, "anthropic-version": "2023-06-01"}
    return {"Authorization": "Bearer " + key}


def error_for(route: Route, status: int) -> ServiceError:
    reason = {
        400: "请求参数不支持，请核对模型、音色和接口类型。",
        401: "API Key 无效，请检查密钥和接口地址。",
        402: "账户余额不足，请检查服务商用量。",
        403: "没有访问权限，请检查密钥、地域和模型权限。",
        404: "找不到接口或模型，请核对地址和模型名。",
        413: "录音或请求过长，请缩短后再试。",
        422: "无法识别请求格式，请核对模型和音色。",
        429: "调用过于频繁或额度不足，请稍后再试。",
    }.get(status, "服务暂时不可用，请稍后重试。")
    return ServiceError(f"{PROVIDERS[route.provider]['name']} 返回 {status}。{reason}", 502)


def allow_outbound(route: Route):
    if os.getenv("SPEAKROOM_TEST") == "1" and urlsplit(route.base).hostname not in LOOPBACK:
        raise ServiceError("测试模式仅使用本地模拟接口。")


@contextmanager
def post(route: Route, key: str, path: str, *, headers=None, **params):
    allow_outbound(route)
    headers = {**auth(route, key), **(headers or {})}
    try:
        with (
            httpx.Client(
                timeout=httpx.Timeout(35, connect=8),
                follow_redirects=False,
                trust_env=False,
            ) as client,
            client.stream("POST", route.base + path, headers=headers, **params) as res,
        ):
            if not res.is_success:
                raise error_for(route, res.status_code)
            yield res
    except httpx.TimeoutException:
        raise ServiceError("API 请求超时，请检查网络或更换模型。", 504) from None
    except httpx.HTTPError:
        raise ServiceError("无法连接所选服务，请检查网络和接口地址。", 502) from None
    except (ValueError, TypeError, KeyError, IndexError, AttributeError):
        raise ServiceError("服务返回的格式有误，请检查模型和接口是否匹配。", 502) from None


def chunks(res: httpx.Response, cancel: Event | None = None) -> Iterator[bytes]:
    total = 0
    started = time.monotonic()
    for chunk in res.iter_bytes():
        if cancel and cancel.is_set():
            return
        total += len(chunk)
        if total > MAX_RESPONSE or time.monotonic() - started > 60:
            raise ServiceError("接口回复太长或超时，请检查服务设置。", 502)
        yield chunk


def read(res: httpx.Response) -> bytes:
    return b"".join(chunks(res))


def events(res: httpx.Response, cancel: Event | None = None) -> Iterator[dict]:
    # Some compatible APIs return a single JSON body even when asked to stream.
    if "application/json" in res.headers.get("content-type", ""):
        yield json.loads(read(res))
        return
    pending = b""
    for chunk in chunks(res, cancel):
        pending += chunk
        *lines, pending = pending.split(b"\n")
        for line in lines:
            if not line.startswith(b"data:"):
                continue
            data = line[5:].strip()
            if data == b"[DONE]":
                return
            if data:
                yield json.loads(data)
    data = pending.removeprefix(b"data:").strip()
    if data and data != b"[DONE]":
        yield json.loads(data)


def chat_tokens(route: Route, key: str, messages: list[dict], cancel: Event) -> Iterator[str]:
    params = {"model": route.model, "messages": messages, "stream": True}
    path = "/chat/completions"
    match route.provider:
        case "anthropic":
            path = "/messages"
            params["max_tokens"] = 1000
            if messages[0]["role"] == "system":
                params.update(system=messages[0]["content"], messages=messages[1:])
        case "qwen":
            path = "/compatible-mode/v1/chat/completions"
            params["enable_thinking"] = False
        case "deepseek":
            params["thinking"] = {"type": "disabled"}
        case "openai":
            if route.model == "gpt-5-mini":
                params["reasoning_effort"] = "minimal"
    count = 0
    with post(route, key, path, json=params) as response:
        for event in events(response, cancel):
            if event.get("error"):
                raise ServiceError("服务商未能生成回复，请检查模型或可用额度。", 502)
            if route.provider == "anthropic":
                if event.get("type") == "message":
                    text = "".join(
                        block.get("text", "")
                        for block in event["content"]
                        if block["type"] == "text"
                    )
                else:
                    text = event.get("delta", {}).get("text", "")
            else:
                choices = event.get("choices")
                if not choices:
                    continue
                choice = choices[0]
                text = choice.get("delta", choice.get("message", {})).get("content")
            if text and isinstance(text, str):
                count += len(text)
                if count > 8000:
                    raise ServiceError("模型回复过长，请切换到普通对话模型。", 502)
                yield text
            if cancel.is_set():
                return
    if not count and not cancel.is_set():
        raise ServiceError("未收到有效文字，请检查所选模型是否支持对话。", 502)
