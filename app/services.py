"""Routing for one user's practice room. Keys never go into public configuration."""

import json
import os
import re
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Literal, Self
from urllib.parse import urlsplit

from keyring.errors import KeyringError
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from .coach import ROOT

PROVIDERS = json.loads((ROOT / "providers.json").read_text())
Kind = Literal["chat", "listen", "speak"]
KINDS: tuple[Kind, ...] = ("chat", "listen", "speak")
SERVICE = "dev.speakroom.api"
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


class ServiceError(Exception):
    """Safe to show verbatim in the app. Never include upstream content or credentials."""

    def __init__(self, message: str, status: int = 400):
        self.message = message
        self.status = status
        super().__init__(message)


class SettingsModel(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid", frozen=True)


class Endpoint(SettingsModel):
    provider: str = "local"
    base: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def validate_endpoint(self) -> Self:
        spec = PROVIDERS.get(self.provider)
        if spec is None:
            raise ValueError("未知服务")
        if self.provider not in {"custom", "qwen"}:
            if self.base != spec["base"]:
                raise ValueError("预设接口地址不可修改")
            return self

        url = urlsplit(self.base)
        if (
            not url.hostname
            or url.username is not None
            or url.password is not None
            or url.query
            or url.fragment
            or self.base.endswith("/")
            or any(c in self.base for c in "\\?#%")
            or not self.base.isascii()
            or re.search(r"\s", self.base)
            or (url.scheme != "https" and not (url.scheme == "http" and url.hostname in LOOPBACK))
            or (url.port is not None and url.port < 1)
            or not re.fullmatch(r"[a-zA-Z0-9./_~-]*", url.path)
            or any(part in {".", ".."} for part in url.path.split("/"))
        ):
            raise ValueError("请填写不带凭据或查询参数的 HTTPS 地址")
        if self.provider == "qwen" and (
            url.path
            or url.port
            or not re.fullmatch(
                r"(?:dashscope(?:-intl|-us)?|[a-z0-9-]+\.[a-z0-9-]+\.maas)\.aliyuncs\.com",
                url.hostname,
            )
        ):
            raise ValueError("请填写百炼的服务域名")
        return self

    @property
    def account(self) -> str:
        return self.provider + "@" + self.base

    @property
    def requires_key(self) -> bool:
        return self.provider != "local" and not (
            self.provider == "custom" and urlsplit(self.base).hostname in LOOPBACK
        )


class Route(Endpoint):
    model: str = Field(default="", max_length=180)
    voice: str = Field(default="", max_length=140)

    def validate_kind(self, kind: Kind) -> Self:
        if kind not in PROVIDERS[self.provider]:
            raise ValueError("此服务不支持该功能")
        if self.provider == "local":
            if self.model or self.voice:
                raise ValueError("本机模型不接受云端参数")
            return self
        if not re.fullmatch(r"[A-Za-z0-9_./:@+~-]+", self.model):
            raise ValueError("请填写模型名称")
        if self.voice and (self.voice in {".", ".."} or not re.fullmatch(r"[\w.:~-]+", self.voice)):
            raise ValueError("音色 ID 无效")
        if kind == "speak" and "voice" in PROVIDERS[self.provider] and not self.voice:
            raise ValueError("请填写音色 ID")
        if kind != "speak" and self.voice:
            raise ValueError("该功能不需要音色")
        return self


class Routes(SettingsModel):
    chat: Route = Route()
    listen: Route = Route()
    speak: Route = Route()

    @model_validator(mode="after")
    def validate_routes(self) -> Self:
        for kind in KINDS:
            getattr(self, kind).validate_kind(kind)
        return self


class KeyUpdate(Endpoint):
    value: SecretStr = Field(min_length=1, max_length=4096)
    remember: bool = True

    @model_validator(mode="after")
    def check_input(self) -> Self:
        if self.provider == "local" or not re.fullmatch("[!-~]+", self.value.get_secret_value()):
            raise ValueError("请检查 API Key")
        return self


class Changes(SettingsModel):
    routes: Routes
    keys: list[KeyUpdate] = Field(default_factory=list, max_length=3)


class Check(SettingsModel):
    kind: Kind
    route: Route
    key: SecretStr | None = Field(default=None, max_length=4096)

    @model_validator(mode="after")
    def check_input(self) -> Self:
        self.route.validate_kind(self.kind)
        if self.key and not re.fullmatch("[!-~]+", self.key.get_secret_value()):
            raise ValueError("请检查 API Key")
        return self


class Saved(SettingsModel):
    routes: Routes = Routes()
    saved: list[Endpoint] = Field(default_factory=list)


class Keychain:
    """Use only the macOS Keychain backend, never a plaintext fallback."""

    @staticmethod
    def backend():
        from keyring.backends.macOS import Keyring

        return Keyring()

    def get(self, account: str) -> str:
        return self.backend().get_password(SERVICE, account) or ""

    def set(self, account: str, value: str):
        self.backend().set_password(SERVICE, account, value)

    def delete(self, account: str):
        backend = self.backend()
        if backend.get_password(SERVICE, account) is not None:
            backend.delete_password(SERVICE, account)


class ServiceStore:
    def __init__(self, path: Path | None, keychain: Keychain | None = None):
        self.path = path
        self.keychain = keychain or Keychain()
        self.lock = threading.RLock()
        self.version = uuid.uuid4().hex
        self.temporary: dict[Endpoint, str] = {}
        self.data = Saved()
        if path and path.is_file():
            try:
                self.data = Saved.model_validate_json(path.read_bytes())
            except (ValueError, OSError):
                # A broken file must never cause accidental outbound requests.
                self.data = Saved()

    @classmethod
    def standard(cls):
        if os.getenv("SPEAKROOM_TEST") == "1":
            return cls(None)
        return cls(Path.home() / "Library/Application Support/Speakroom/services.json")

    def public(self) -> dict:
        with self.lock:
            known = {e.account for e in self.data.saved} | {e.account for e in self.temporary}
            missing = []
            for kind in KINDS:
                entry = getattr(self.data.routes, kind)
                if entry.requires_key and entry.account not in known:
                    missing.append(kind)
            return {
                "missing": missing,
                **self.data.model_dump(),
                "session": [e.model_dump() for e in self.temporary],
                "version": self.version,
            }

    def require(self, version: str | None):
        if version != self.version:
            raise ServiceError("服务设置已在另一窗口更改，请刷新后重试。", 409)

    def connection(self, kind: Kind, version: str | None) -> tuple[Route, str]:
        with self.lock:
            route = getattr(self.data.routes, kind)
            if route.provider == "local":
                return route, ""
            self.require(version)
            return route, self._key(route)

    def _key(self, route: Route) -> str:
        endpoint = Endpoint(provider=route.provider, base=route.base)
        key = self.temporary.get(endpoint, "")
        if not key and endpoint in self.data.saved:
            try:
                key = self.keychain.get(route.account)
            except (KeyringError, OSError, RuntimeError):
                raise ServiceError("钥匙串暂不可用，请解锁或重新填写密钥。") from None
        if not key and route.requires_key:
            raise ServiceError("请在练习设置的「AI 服务」中填写该服务的 API Key。")
        return key

    def for_test(self, check: Check, version: str | None) -> str:
        with self.lock:
            self.require(version)
            return check.key.get_secret_value() if check.key else self._key(check.route)

    def _commit(self, data: Saved):
        if self.path:
            path = self.path
            tmp = None
            try:
                path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
                    tmp = Path(f.name)
                    f.write(data.model_dump_json(indent=2).encode())
                tmp.replace(path)
            except OSError:
                raise ServiceError("无法保存服务配置，请检查文件夹权限。") from None
            finally:
                if tmp:
                    tmp.unlink(missing_ok=True)
        self.data = data
        self.version = uuid.uuid4().hex

    def _apply(self, data: Saved, writes: dict[str, str | None]):
        """Roll back earlier Keychain writes if a later update or the file save fails."""
        if writes and self.path is None and type(self.keychain) is Keychain:
            raise ServiceError("测试窗口只允许临时密钥。")
        undo = {}

        def write(account, secret):
            if secret:
                self.keychain.set(account, secret)
            else:
                self.keychain.delete(account)

        try:
            for account, secret in writes.items():
                old = self.keychain.get(account)
                write(account, secret)
                undo[account] = old
            self._commit(data)
        except (KeyringError, OSError, RuntimeError, ServiceError) as error:
            failed = False
            for account, secret in undo.items():
                try:
                    write(account, secret)
                except (KeyringError, OSError, RuntimeError):
                    failed = True
            if failed:
                raise ServiceError(
                    "保存失败，部分密钥未能还原。请解锁 Mac 钥匙串后检查。"
                ) from None
            if isinstance(error, ServiceError):
                raise
            raise ServiceError("无法更新 Mac 钥匙串。请先解锁，或改用临时密钥。") from None

    def update(self, changes: Changes, version: str | None) -> dict:
        with self.lock:
            self.require(version)
            credentials = {Endpoint(provider=k.provider, base=k.base): k for k in changes.keys}
            routes = [getattr(changes.routes, kind) for kind in KINDS]
            used = {Endpoint(provider=r.provider, base=r.base) for r in routes}
            if not credentials.keys() <= used:
                raise ServiceError("密钥与选择的接口不匹配。")
            saved = list(self.data.saved)
            temporary = dict(self.temporary)
            if any(
                e.requires_key and e not in credentials and e not in saved and e not in temporary
                for e in used
            ):
                raise ServiceError("请为所选服务填写 API Key。")
            writes = {}
            for endpoint, entry in credentials.items():
                if entry.remember:
                    writes[endpoint.account] = entry.value.get_secret_value()
                    if endpoint not in saved:
                        saved.append(endpoint)
                    temporary.pop(endpoint, None)
                else:
                    temporary[endpoint] = entry.value.get_secret_value()
            self._apply(Saved(routes=changes.routes, saved=saved), writes)
            self.temporary = temporary
            return self.public()

    def forget(self, endpoint: Endpoint, version: str | None) -> dict:
        with self.lock:
            self.require(version)
            saved = list(self.data.saved)
            writes = {}
            if endpoint in saved:
                writes[endpoint.account] = None
                saved.remove(endpoint)
            # Do not leave an active route pointing to a credential we just removed.
            routes = self.data.routes.model_dump()
            for kind in KINDS:
                if getattr(self.data.routes, kind).account == endpoint.account:
                    routes[kind] = Route().model_dump()
            self._apply(Saved(routes=Routes.model_validate(routes), saved=saved), writes)
            self.temporary.pop(endpoint, None)
            return self.public()
