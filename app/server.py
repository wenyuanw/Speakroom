import asyncio
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from threading import Event
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .cloud_coach import ApiCoach
from .cloud_voice import synthesize, transcribe
from .coach import LEVELS, ROOT, SCENES
from .coach import Request as CoachRequest
from .engine import MAX_SECONDS, RATE, Listener, NoSpeech, Teacher, Voice
from .pronunciation import Assessor
from .scenarios import SceneRequest, generate_scene
from .services import KINDS, Changes, Check, Endpoint, Kind, ServiceError, ServiceStore

log = logging.getLogger("uvicorn.error")


class SpeechRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    text: str = Field(min_length=1, max_length=320, pattern="[A-Za-z]")
    speed: float = Field(default=1, ge=0.6, le=1.35)
    voice: Literal["af_heart", "am_michael", "bf_emma", "bm_george"] = "af_heart"


class Reference(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    text: str = Field(min_length=1, max_length=1200, pattern="[A-Za-z]")


@asynccontextmanager
async def lifespan(app: FastAPI):
    with (
        ThreadPoolExecutor(4, thread_name_prefix="api") as cloud_pool,
        ThreadPoolExecutor(1, thread_name_prefix="speech") as speech_pool,
        ThreadPoolExecutor(1, thread_name_prefix="coach") as coach_pool,
        ThreadPoolExecutor(1, thread_name_prefix="pronunciation") as pronunciation_pool,
    ):
        app.state.services = ServiceStore.standard()
        app.state.cloud_pool = cloud_pool
        app.state.speech_pool = speech_pool
        app.state.coach_pool = coach_pool
        app.state.pronunciation_pool = pronunciation_pool
        app.state.assessor = None
        app.state.models = {}
        activate_models()
        yield
        await asyncio.gather(*app.state.models.values(), return_exceptions=True)


def prepare_voice():
    voice = Voice()
    voice.speak(SCENES["cafe"]["opening"]["en"], "af_heart", 1)
    return voice


def activate_models():
    """Run on the event loop. Never load the local LLM for cloud dialogue."""
    routes = app.state.services.data.routes
    for kind in KINDS:
        if getattr(routes, kind).provider == "local":
            local_task(kind)
        else:
            app.state.models.pop(kind, None)


def local_task(kind: Kind):
    models = app.state.models
    if kind not in models:
        pool = app.state.speech_pool if kind == "speak" else app.state.coach_pool
        constructor = {"chat": Teacher, "listen": Listener, "speak": prepare_voice}[kind]
        task = asyncio.get_running_loop().run_in_executor(pool, constructor)

        def report(future):
            if future.cancelled():
                return
            if error := future.exception():
                log.error(
                    "Startup failure for %s (%s). Check local weights.", kind, type(error).__name__
                )
            else:
                log.info("Local %s model ready.", kind)

        task.add_done_callback(report)
        models[kind] = task
    return models[kind]


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])


@app.middleware("http")
async def local_app(request: Request, call_next):
    if request.method == "POST":
        origin = request.headers.get("origin")
        if origin and origin != f"{request.url.scheme}://{request.headers.get('host')}":
            return JSONResponse({"detail": "只接受本机页面的请求。"}, status_code=403)
        if request.headers.get("sec-fetch-site") == "cross-site":
            return Response(status_code=403)
        limit = {
            "/api/listen": MAX_SECONDS * RATE * 2,
            "/api/pronunciation": MAX_SECONDS * RATE * 2 + 8193,
        }.get(request.url.path, 80_000)
        size = request.headers.get("content-length", "")
        if not size.isdigit() or int(size) > limit:
            return JSONResponse({"detail": "录音或对话太长，请缩短后重试。"}, status_code=413)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Permissions-Policy"] = "microphone=(self), camera=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; "
        "img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    )
    if request.url.path == "/api/services" and app.state.services.path is None:
        response.headers["X-Speakroom-Test"] = "1"
    if request.url.path == "/" or request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
async def health():
    def status(kind):
        future = app.state.models.get(kind)
        if future is None:
            return "ready"
        if not future.done():
            return "loading"
        return "error" if future.exception() else "ready"

    return {
        "app": "speakroom",
        "teacher": max((status("chat"), status("listen")), key=["ready", "loading", "error"].index),
        "voice": status("speak"),
    }


async def loaded(future):
    try:
        return await asyncio.shield(future)
    except Exception as exc:
        raise HTTPException(503, "本地模型未能载入，请重新运行启动脚本。") from exc


@app.exception_handler(ServiceError)
async def service_error(_: Request, error: ServiceError):
    return JSONResponse({"detail": error.message}, status_code=error.status)


@app.exception_handler(RequestValidationError)
async def invalid_fields(request: Request, error: RequestValidationError):
    # Pydantic's normal validation response contains the original input. Do not
    # reflect any key, prompt or recording content to a client.
    if request.url.path.startswith("/api/services"):
        message = "请检查服务商、模型和密钥。地址需用 HTTPS，本机地址可用 HTTP。"
    elif request.url.path == "/api/scenes":
        message = "请用 2 到 200 个字符描述想练习的情境。"
    else:
        message = "练习数据格式有误，请切换场景后重试。"
    return JSONResponse({"detail": message}, status_code=422)


def version(request: Request):
    return request.headers.get("x-speakroom-version")


async def connection(request: Request, kind: Kind):
    return await asyncio.to_thread(app.state.services.connection, kind, version(request))


@app.get("/api/services")
def services():
    return app.state.services.public()


@app.post("/api/services")
async def configure(request: Request, data: Changes):
    result = await asyncio.to_thread(app.state.services.update, data, version(request))
    activate_models()
    return result


@app.post("/api/services/forget")
async def forget(request: Request, data: Endpoint):
    result = await asyncio.to_thread(app.state.services.forget, data, version(request))
    activate_models()
    return result


async def local_sound(text, voice="af_heart", speed=1):
    speaker = await loaded(local_task("speak"))
    return await asyncio.get_running_loop().run_in_executor(
        app.state.speech_pool, speaker.speak, text, voice, speed
    )


def safe_test_message(text: str, key: str) -> str:
    value = text.replace(key, "[已隐藏]") if key else text
    return " ".join(value.split())


@app.post("/api/services/check")
async def test_service(request: Request, data: Check):
    key = await asyncio.to_thread(app.state.services.for_test, data, version(request))
    if data.route.provider == "local":
        await loaded(local_task(data.kind))
        return {"message": "本机模型已就绪。"}
    if data.kind == "chat":
        from .transport import chat_tokens

        messages = [
            {
                "role": "user",
                "content": "Greet an English learner in one short sentence. Only give the greeting.",
            }
        ]

        def probe():
            return "".join(chat_tokens(data.route, key, messages, Event()))

        reply = await asyncio.to_thread(probe)
        return {"message": "连接成功 · " + safe_test_message(reply, key)[:90]}
    if data.kind == "listen":
        # A fixed synthetic test phrase, never a learner recording.
        sample = (ROOT / "app" / "voice-check.pcm").read_bytes()
        try:
            info = await asyncio.to_thread(transcribe, data.route, key, sample)
        except NoSpeech as exc:
            raise ServiceError("已连接，但服务未识别出测试句。", 502) from exc
        return {"message": "识别结果 · " + safe_test_message(info["text"], key)[:100]}
    audio = await asyncio.to_thread(
        synthesize, data.route, key, "Hi, I'm Milo. Ready to practice?", 1
    )
    return Response(audio, media_type="audio/wav")


@app.post("/api/listen")
async def listen(request: Request):
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "只接受 16 kHz 单声道 PCM。")
    route, key = await connection(request, "listen")
    pcm = await request.body()
    try:
        if route.provider != "local":
            return await asyncio.get_running_loop().run_in_executor(
                app.state.cloud_pool, transcribe, route, key, pcm
            )
        listener = await loaded(local_task("listen"))
        return await asyncio.get_running_loop().run_in_executor(
            app.state.coach_pool, listener.listen, pcm
        )
    except NoSpeech as exc:
        raise HTTPException(422, str(exc)) from exc
    except (ServiceError, HTTPException):
        raise
    except Exception as exc:
        log.error("Transcription failed (%s)", type(exc).__name__)
        raise HTTPException(503, "语音识别失败，请重试。") from exc


def assess_locally(pcm: bytes, text: str):
    # Serialized on a separate CPU worker. No cloud credentials, audio files or
    # language model requests are involved, even with all three routes external.
    if app.state.assessor is None:
        app.state.assessor = Assessor()
    return app.state.assessor.assess(pcm, text)


@app.post("/api/pronunciation")
async def pronunciation(request: Request):
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "请发送参考句和单声道录音。")
    # One JSON line followed by raw PCM. Avoid putting speech in URLs or
    # request headers and keep even a 45-second take entirely in memory.
    header, _, pcm = (await request.body()).partition(b"\n")
    if len(header) > 8192 or len(pcm) % 2 or not (RATE // 5 <= len(pcm) // 2 <= MAX_SECONDS * RATE):
        raise HTTPException(422, "请录一段不超过 45 秒的英语。")
    try:
        target = Reference.model_validate_json(header)
    except ValueError as exc:
        raise HTTPException(422, "需要一段清晰的英文参考句。") from exc
    try:
        return await asyncio.get_running_loop().run_in_executor(
            app.state.pronunciation_pool, assess_locally, pcm, target.text
        )
    except NoSpeech as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        log.error("Pronunciation assessment failed (%s)", type(exc).__name__)
        raise HTTPException(503, "本机评分暂不可用。可重新启动练习室检查模型。") from exc


@app.post("/api/speak")
async def speak(request: Request, data: SpeechRequest):
    route, key = await connection(request, "speak")
    try:
        if route.provider == "local":
            audio = await local_sound(data.text, data.voice, data.speed)
        else:
            audio = await asyncio.get_running_loop().run_in_executor(
                app.state.cloud_pool, synthesize, route, key, data.text, data.speed
            )
    except (ServiceError, HTTPException):
        raise
    except Exception as exc:
        log.error("Speech synthesis failed (%s)", type(exc).__name__)
        raise HTTPException(503, "朗读失败，请稍后重试。") from exc
    return Response(audio, media_type="audio/wav")


async def language_model(request: Request):
    route, key = await connection(request, "chat")
    if route.provider == "local":
        return await loaded(local_task("chat")), app.state.coach_pool
    return ApiCoach(route, key), app.state.cloud_pool


@app.post("/api/coach")
async def coach(request: Request, data: CoachRequest):
    teacher, pool = await language_model(request)
    return stream_result(
        pool, lambda emit, cancel: teacher.respond(data, emit, cancel), "这次没能生成回答，请重试。"
    )


@app.post("/api/scenes")
async def scenes(request: Request, data: SceneRequest):
    teacher, pool = await language_model(request)
    return stream_result(
        pool,
        lambda emit, cancel: generate_scene(
            data,
            LEVELS[data.level],
            teacher.tokens,
            emit,
            cancel,
            retry_local=pool is app.state.coach_pool,
        ),
        "场景没有生成完整，请换个说法或重新生成。",
    )


def stream_result(pool, run, failure: str):
    loop = asyncio.get_running_loop()
    events = asyncio.Queue()
    cancel = Event()

    def emit(payload):
        if not cancel.is_set():
            loop.call_soon_threadsafe(events.put_nowait, payload)

    def generate():
        try:
            result = run(emit, cancel)
            emit({"result": result})
        except ServiceError as exc:
            emit({"error": exc.message})
        except Exception as exc:  # noqa: BLE001 - report worker failures without logging learner data
            if not cancel.is_set():
                log.error("Generation failed (%s)", type(exc).__name__)
                emit({"error": failure})

    async def stream():
        work = loop.run_in_executor(pool, generate)
        try:
            while True:
                event = await events.get()
                yield json.dumps(event, ensure_ascii=False) + "\n"
                if "result" in event or "error" in event:
                    break
        finally:
            cancel.set()
            work.cancel()

    return StreamingResponse(stream(), media_type="application/x-ndjson")


app.mount("/", StaticFiles(directory=ROOT / "dist", html=True, check_dir=False), name="client")
