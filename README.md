<p align="center">
  <img src="public/art/milo.png" width="108" alt="戴着耳机的英语陪练 Milo">
</p>

<h1 align="center">Speakroom</h1>

<p align="center"><strong>在 Mac 上和 Milo 练英语口语</strong><br>
中文提示 · 英文对话 · 本机发音反馈</p>

<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/services.md">配置 AI 服务</a> ·
  <a href="docs/pronunciation.md">评分方法</a> ·
  <a href="docs/development.md">开发与排错</a>
</p>

从点一杯咖啡开始，或用一句话描述下一次英语面试。Milo 会扮演对方，听你开口、追问细节，再给出更自然的说法。遇到发音难点，可以点进一个单词，听示范、看口型提示，再录一次对比。

![Speakroom 练习室，咖啡店点单](docs/practice.png)

## 快速开始

适用于 **Apple 芯片 Mac**，界面和讲解使用中文。首次安装需要联网访问软件包仓库、GitHub 和 Hugging Face。模型约 4.04 GiB，另需依赖和构建空间。装好后默认在本机运行，无需 API Key。

### 1. 准备环境

- 安装 Xcode 命令行工具。若还没有，运行 `xcode-select --install` 并等安装完成。桌面入口的最低部署目标为 macOS 14。
- 安装 [uv](https://docs.astral.sh/uv/)、[Node.js](https://nodejs.org/) 和 [pnpm](https://pnpm.io/)。项目使用 Python 3.12，开发环境为 Node.js 26、pnpm 12。
- 已安装 Homebrew 的用户可按需运行以下命令。已有工具可以跳过对应步骤。

```sh
brew install uv node pnpm
uv python install 3.12
```

### 2. 克隆并启动

```sh
git clone https://github.com/wenyuanw/Speakroom.git
cd Speakroom
./启动口语练习.command
```

脚本会根据锁文件安装依赖，构建前端，下载并校验模型，随后打开 [本机练习室](http://127.0.0.1:8756)。练习期间保留终端窗口。按 `Control + C` 停止服务并释放模型内存。下次可以在访达中双击启动脚本。

### 3. 可选的 Mac 桌面入口

如希望使用独立窗口，在项目根目录运行以下命令。

```sh
./macos/Build.command
open ./Speakroom.app
```

`Speakroom.app` 由 Swift 和 WKWebView 构建，使用本机临时签名。它会记录项目路径，移动项目后需要重建。退出应用时，它会停止自己启动的服务。如果复用了终端中已有的服务，请在原终端停止。

## 第一次练习

1. 点「听一遍」听开场。点击橙色麦克风或按空格，第一次需要允许使用麦克风。
2. 说一句英语，例如 “Could I get a latte, please?” 默认停顿 1.8 秒后自动发送。也可以再点麦克风或按空格结束，按 Esc 取消。单句最多 45 秒。
3. 看「表达建议」，点发音分数回听单词，或点「重说这一句」。卡住时切到「开口提示」，先听慢速示范再跟读。跟读会分别显示发音参考分和转写用词对比，点「用这句回答」才把这次跟读加入对话。
4. 开启「连续对话」后，第一次仍由你手动开麦。Milo 说完会轮流开麦，点击停止播放或取消录音即可打断。离开练习页会关闭正在使用的麦克风。
5. 结束后可以从「练习记录」回顾对话，单独跟读改进后的句子，或按同样的角色重新练习。每日时长根据保留的对话语音估算，不含播放、等待和未提交的跟读。

查看[点单对话](docs/conversation.png)和[跟读改进句](docs/review.png)的示例。上方可直接调语速、回顾本轮文字。点中文翻译可隐藏字幕。右上角「练习设置」可调美音或英音、停顿时长、每日目标和所用服务。

开口后，点「练习目标」下的任意一项可以修正自动勾选。下一轮会沿用修正后的进度。如果重说并替换上一句，那一句的自动判断和手动修改也会一起替换。

## 用一句话练发音

[查看逐词发音反馈](docs/pronunciation.png)

1. 打开顶部的「发音训练」，可以[选择易混音](docs/pronunciation-studio.png)、用本轮提示，或输入英文单词和短句。比如选 three / free，先听区别，再读 “I would like three tickets, please.”
2. 读完看整句参考分。点一个词，再点音标，可以看中文口型提示、听例词和回听自己说的那段。橙色下划线标出值得重点练的音。没听清的部分会留空。
3. 点「单独练」把这个词读顺，再返回整句点「再练一遍」。可以[查看分差](docs/pronunciation-retry.png)和回听上次录音。独立训练不会发送给 Milo。
4. 在对话中点发音分数也能看详情。若语音转写听错了词，可以点「修改参考句」，用原录音在本机重新评分。原对话和保存的分数保持不变。

评分直接分析录音，固定在本机完成，不需要新密钥。以常见美式读音为参考，只评音素匹配，分数会受噪声、口音与连读影响。详见[评分方法、误差与局限](docs/pronunciation.md)。

## 让 AI 出题

> 试着输入「我在机场转机，上一班飞机晚点了。我要向地勤确认能否改签，并询问行李去向。」[查看场景预览](docs/scene.png)

- 「切换场景」有咖啡店点单、聊聊周末、酒店入住、机场值机、英语面试、自由对话。窄窗口可以点 Milo 旁边的场景名称。
- 在「AI 定制」选初级、中级或进阶。直接点「随机生成场景」，或输入想演练的具体情境，按 ⌘ Enter 也可生成。例如「我想在国外的商店退一双不合脚的鞋」或「我需要向客户解释延期，请对方接受分两次交付」。
- 模型先安排双方角色和三个口语目标，再准备英文开场、中文翻译和两种示范回答。需要学员主动提问时，Milo 会先用简短招呼让出话轮。插图按情境从本地插画中选取。
- 可以试听、换一版、只保存或保存并开始。「我的场景」保留最近 50 项。移除场景不影响已存的对话。选题、目标判定和语言建议由模型辅助生成，有时会误解人物或语境，可以换一版再练。

## 本地模型与 API

首次启动会安装全部本地模型。之后可以离线练习，也可以为每个步骤单独选择云服务。

| 功能 | 默认模型 | 可选接口 |
| --- | --- | --- |
| 对话、场景和表达建议 | [Qwen3.5 4B，MLX 4 bit](https://huggingface.co/mlx-community/Qwen3.5-4B-MLX-4bit) | OpenAI、DeepSeek、阿里云百炼、Claude、Gemini、Groq、OpenAI 兼容 |
| 英语语音识别 | [Whisper small.en，MLX](https://huggingface.co/mlx-community/whisper-small.en-mlx) | OpenAI、阿里云百炼、Groq、ElevenLabs、Deepgram、OpenAI 兼容 |
| 英文朗读 | [Kokoro 1.0，ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) | OpenAI、阿里云百炼、ElevenLabs、Deepgram、OpenAI 兼容 |
| 发音评分与纠音 | [HuBERT](https://huggingface.co/ron-jo/hubert-base-phoneme-en-onnx)、[wav2vec 2.0](https://huggingface.co/vksbhandary/pronunciation-en) 和 [CMUdict](https://github.com/cmusphinx/cmudict) | 只在本机评分 |

打开「练习设置 → AI 服务」，分别选择对话与出题、语音识别、英文朗读。可只替换其中一项。例如想用 DeepSeek 出题，同时把录音和声音留在本机，只需修改「对话与出题」。填好密钥后可先测试，再点「保存并启用」。详见 [API 设置与数据流](docs/services.md)。

## 数据保存在什么地方

- 默认监听 `127.0.0.1:8756`。Mac 应用和不同浏览器分别保存自己的偏好、场景和文字记录，服务商配置在同一台 Mac 的本机服务内共用。
- 当前对话和最近 50 次已结束的文字记录保存在当前客户端的本地存储。可在「练习记录」中逐条删除。Mac 应用和浏览器之间不自动同步进度。
- 当前窗口在内存中保留最近 24 条对话录音供回听。结束、切换场景或刷新会清除。每轮文字记录可附带一个发音参考分和一个待练单词。独立发音训练不写入练习记录。
- 使用第三方识别时，对话和需要转写的跟读会把音频发给所选供应商。独立发音训练、单词重练和原录音重新评分无需转写。点击示范、对比或例词时，朗读服务会收到对应文字。
- API Key 可只在本机服务进程内暂存，也可保存到 Mac 钥匙串。模型名、服务地址和音色等非密钥设置在 `~/Library/Application Support/Speakroom/services.json`。密钥不写入项目、浏览器存储和配置文件。
- 调用和测试第三方接口可能产生费用。模型和配音只用于练习。请用虚构的订单号、证件号和个人信息。

## 项目文档

| 想了解的内容 | 入口 |
| --- | --- |
| 切换模型、配置密钥、了解哪些数据会发给第三方 | [API 设置与数据流](docs/services.md) · [服务预设](providers.json) |
| 理解发音分数，复现公开语料的评估 | [发音评分与局限](docs/pronunciation.md) |
| 本地开发、自动化测试、下载排错、清除记录和卸载 | [开发与维护指南](docs/development.md) |
| 修改内置场景或查看素材来源 | [场景配置](scenes.json) · [插画说明](docs/artwork.md) |
| 核对模型版本、体积和 SHA-256 | [下载脚本](scripts/models.py) · [模型清单](scripts/assets.json) |

仓库包含源码、示例截图、插画和测试样例。依赖、模型权重和构建产物由本机生成或下载，各第三方组件和模型适用其各自的许可条款。
