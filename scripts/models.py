"""Install pinned public model files only when missing or damaged, with SHA-256 checks."""

import argparse
import hashlib
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent / "models"
FILES = json.loads((HERE / "assets.json").read_text())
SOURCES = {
    "coach": "https://huggingface.co/mlx-community/Qwen3.5-4B-MLX-4bit/resolve/"
    "32f3e8ecf65426fc3306969496342d504bfa13f3",
    "whisper": "https://huggingface.co/mlx-community/whisper-small.en-mlx/resolve/"
    "52a88bf6e98b114a210c21bb83e22d6e1505cb73",
    "voice": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0",
}


def valid(file: Path, size: int, sha: str) -> bool:
    if not file.is_file() or file.stat().st_size != size:
        return False
    with file.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest() == sha


def ensure(name: str, check: bool):
    size, sha = FILES[name]
    target = ROOT / name
    if valid(target, size, sha):
        return
    if check:
        raise SystemExit(f"模型缺失或损坏：{target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    group, filename = name.split("/")
    url = f"{SOURCES[group]}/{filename}"
    print(f"正在下载 {name}（{size / 1_000_000:.1f} MB）", flush=True)
    command = [
        "curl",
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--retry",
        "3",
        "--connect-timeout",
        "20",
        "--speed-limit",
        "1024",
        "--speed-time",
        "45",
        "--output",
        str(part),
        url,
    ]
    if part.is_file() and 0 < part.stat().st_size < size:
        subprocess.run([*command, "--continue-at", "-"], check=False)
    if not valid(part, size, sha):
        subprocess.run(command, check=True)
    if not valid(part, size, sha):
        raise SystemExit(f"下载校验失败，请重试：{name}")
    part.replace(target)
    print(f"已校验 {name}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="只校验，不下载")
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda name: ensure(name, args.check), FILES))
    print("本地模型校验通过。")
