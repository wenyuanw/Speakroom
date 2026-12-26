#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.local/bin:$HOME/Library/pnpm:$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/local/bin:$PATH"
export SPEAKROOM_PORT="${SPEAKROOM_PORT:-8756}"
url="http://127.0.0.1:$SPEAKROOM_PORT"
[[ "$SPEAKROOM_PORT" == <1-65535> ]] || { print '端口号无效。'; exit 1; }
if curl --noproxy '*' -fs --max-time 2 "$url/api/health" | grep -q '"app":"speakroom"'; then
  print "Speakroom 已在运行  $url"
  [[ "${1:-}" == "--no-open" ]] || open "$url"
  exit 0
fi
if [[ "$(uname -sm)" != "Darwin arm64" ]]; then
  print "本地模型需要 Apple 芯片 Mac，请在原生终端运行。"
  exit 1
fi

if [[ ! -x .venv/bin/python || ! -f .venv/.speakroom-sync || uv.lock -nt .venv/.speakroom-sync || pyproject.toml -nt .venv/.speakroom-sync ]]; then
  command -v uv >/dev/null || { print "首次安装需要 uv。"; exit 1; }
  uv sync --frozen
  touch .venv/.speakroom-sync
fi
if [[ ! -f dist/index.html || -n "$(find src public index.html scenes.json providers.json package.json pnpm-lock.yaml vite.config.ts -type f -newer dist/index.html -print -quit 2>/dev/null)" ]]; then
  command -v pnpm >/dev/null || { print "首次构建需要 Node.js 和 pnpm。"; exit 1; }
  if [[ ! -x node_modules/.bin/vite || pnpm-lock.yaml -nt node_modules/.modules.yaml ]]; then
    pnpm install --frozen-lockfile
  fi
  pnpm build
fi

print '正在检查 Speakroom 本地模型…'
.venv/bin/python scripts/models.py
print "练习地址  $url"
print "保留此窗口即可练习。按 Control + C 停止服务并释放模型内存。"
if [[ "${1:-}" != "--no-open" ]]; then
  export SPEAKROOM_OPEN=1
fi
exec .venv/bin/python -m app
