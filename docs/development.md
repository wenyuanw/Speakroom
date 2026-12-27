# 开发与维护指南

[返回首页](../README.md) · [服务与密钥](services.md) · [发音评估](pronunciation.md)

## 从源码运行

使用 Apple 芯片 Mac 的原生终端。运行 `uname -sm` 应看到 `Darwin arm64`。项目依赖 Python 3.12、uv、Node.js 和 pnpm，桌面入口还需要 Xcode 命令行工具。首次安装见[快速开始](../README.md#快速开始)。

### 一键启动

在仓库根目录运行 `./启动口语练习.command`。它会安装依赖、构建网页、校验模型并打开浏览器。加 `--no-open` 可只启动本机服务。检测到已有的 Speakroom 服务时，脚本会复用它。要让新的后端代码或依赖生效，需要先停止原服务。

默认地址为 `http://127.0.0.1:8756`。端口冲突时可在终端单次指定别的端口。

```sh
SPEAKROOM_PORT=8866 ./启动口语练习.command
```

桌面版和 Vite 代理默认访问 8756。浏览器按来源保存数据，换端口会看到独立的练习记录。

### 分步启动

需要定位具体失败步骤时，在项目根目录逐行执行。首次准备模型时保持网络连接。

```sh
uv sync --frozen
pnpm install --frozen-lockfile
pnpm build
uv run --frozen python scripts/models.py
pnpm start
```

在第二个终端运行 `pnpm dev` 可以使用带热更新的 Vite 界面。打开 Vite 打印的本机地址，`/api` 请求会转给已启动的 FastAPI 服务。修改 Python 代码后重启后端。只运行 `pnpm start` 时需要事先准备好页面和模型。

## 源码地图

| 位置 | 负责的功能 |
| --- | --- |
| [src/App.tsx](../src/App.tsx) · [src/usePractice.ts](../src/usePractice.ts) | 练习界面、对话进度、重试和历史记录 |
| [src/sound.ts](../src/sound.ts) · [public/recorder.js](../public/recorder.js) | 麦克风采集、播放、停顿判断与取消 |
| [app/server.py](../app/server.py) · [app/engine.py](../app/engine.py) | 本机 API、模型初始化、英文识别和朗读 |
| [app/coach.py](../app/coach.py) · [app/scenarios.py](../app/scenarios.py) | 陪练回复、难度、角色和场景目标 |
| [app/pronunciation.py](../app/pronunciation.py) · [src/PronunciationStudio.tsx](../src/PronunciationStudio.tsx) | 本机评分、纠音、单词重练和两次录音对比 |
| [app/services.py](../app/services.py) · [providers.json](../providers.json) | 服务选择、地址校验、钥匙串和默认模型 |
| [macos/Speakroom.swift](../macos/Speakroom.swift) | 桌面窗口、麦克风授权、服务启动和退出 |
| [scripts/models.py](../scripts/models.py) · [assets.json](../scripts/assets.json) | 固定下载版本、断点重试、文件体积和 SHA-256 |

## 验证修改

安装好依赖后可先运行静态检查、生产构建和单元测试。

```sh
uv run --frozen ruff check app scripts tests
pnpm build
pnpm test
```

`pnpm test` 依次运行 pytest 和 Node.js 测试。外部服务测试使用模拟 HTTP、事件流、WebSocket 和内存钥匙串，不能验证真实账号权限、供应商计费或系统授权弹窗。

准备好模型和 Google Chrome 后，可以运行完整的浏览器测试和桌面自检。先确保端口 18756、18757 空闲。

```sh
uv run --frozen python scripts/models.py --check
pnpm test:e2e
./macos/Build.command
./Speakroom.app/Contents/MacOS/Speakroom --self-test
```

- Playwright 在 Chrome 中使用合成输入和 18756 测试端口。桌面自检使用临时 WebKit 存储与 18757 测试端口。两者都无需打开真实麦克风。
- `uv run --frozen python -m scripts.evaluate_goals` 会加载本机对话模型，对照 8 个场景的 33 个英文回答，打印目标匹配数与差异。发音评估另见[复现检查](pronunciation.md#复现检查)。
- 真机体验可从咖啡店点单开始。检查首次授权、实际收音、慢速示范、取消录音、逐词回听和结束后重开记录。提交问题时请隐去密钥、真实对话和个人资料。

## 排查常见问题

| 现象 | 建议检查 |
| --- | --- |
| 首次启动较久 | 在终端执行启动脚本查看进度。模型约 4.04 GiB。用 `uv run --frozen python scripts/models.py --check` 只校验本地文件，去掉 `--check` 可重试下载缺失或损坏的文件。 |
| 能对话但无法打分 | 发音模型首次下载失败时可以继续对话。网络恢复后再运行模型安装命令。评分时用短句、避免噪声并确认参考句正确。 |
| 无法连接本机服务 | 打开 [健康检查](http://127.0.0.1:8756/api/health) 查看 `app`、`teacher` 和 `voice`。启动过程中可能显示 `loading`。桌面启动日志在 `.run/mac.log`。 |
| 应用找不到启动脚本 | 应用依赖构建时的项目路径。移动或重新克隆后，在新项目根目录运行 `./macos/Build.command`。 |
| 无法录音或没有声音 | 在「系统设置 → 隐私与安全性 → 麦克风」检查应用权限。浏览器还需单独允许网页录音。点「听一遍」并检查系统输出设备。 |
| 云端服务报错 | 核对模型、地址和密钥，使用「测试连接」。可切回「全部用本机」并保存。详见[接口排查](services.md#保存密钥和排查)。 |

## 清除数据和卸载

只想释放模型空间时，先停止服务，再移除仓库内的 `models/`。下次启动会重新下载。要彻底卸载，请先保存需要保留的内容，再按以下范围处理。

1. 在「练习设置 → AI 服务 → 管理密钥」删除保存的密钥。也可在「钥匙串访问」中查找服务名 `dev.speakroom.api`。删除本机副本不会吊销供应商账号中的密钥。
2. 关闭桌面应用和练习页面，停止启动脚本。窗口关闭后将释放其中的录音。浏览器的文字记录、设置和自定义场景在对应来源的本地存储键 `speakroom.v1.book` 中。使用浏览器开发工具只移除该键，避免清空其他本机网站的数据。
3. 删除项目目录和另外复制的 `Speakroom.app`。项目内含虚拟环境、依赖、模型、编译结果、测试输出和日志。删除前确认没有需要保留的未提交修改。
4. 如需移除服务配置和桌面记录，检查 `~/Library/Application Support/Speakroom/`，以及 `~/Library/WebKit/`、`~/Library/HTTPStorages/`、`~/Library/Caches/` 中名为 `dev.speakroom.local` 的目录。桌面偏好文件为 `~/Library/Preferences/dev.speakroom.local.plist`。只处理该应用的项目，保留共用工具及其缓存。
