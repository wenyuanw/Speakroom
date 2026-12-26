# Speakroom

和 Milo 听一句、说一句。可以用中文或英文描述想演练的场景，开始后用英语接话。想单独练某个音，可以输入参考句再开口跟读。

![Speakroom 口语练习室](docs/practice.png)

## 在这台 Mac 上开始

双击项目目录里的 **Speakroom.app**。也可以双击 **启动口语练习.command**，在浏览器打开 [本机练习室](http://127.0.0.1:8756)。两种入口都只在本机启动服务。

1. 点「听一遍」听开场。点击橙色麦克风或按空格，第一次需要允许使用麦克风。
2. 说一句英语，例如 “Could I get a latte, please?” 默认停顿 1.8 秒后自动发送。也可以再点麦克风或按空格结束，按 Esc 取消。单句最多 45 秒。
3. 看「表达建议」，点发音分数回听单词，或点「重说这一句」。卡住时切到「开口提示」，先听慢速示范再跟读。跟读会分别显示发音参考分和转写用词对比，点「用这句回答」才把这次跟读加入对话。
4. 开启「连续对话」后，第一次仍由你手动开麦。Milo 说完会轮流开麦，点击停止播放或取消录音即可打断。离开练习页会关闭正在使用的麦克风。
5. 结束后可以从「练习记录」回顾对话，单独跟读改进后的句子，或按同样的角色重新练习。每日时长根据保留的对话语音估算，不含播放、等待和未提交的跟读。

查看[点单对话](docs/conversation.png)和[跟读改进句](docs/review.png)的示例。上方可直接调语速、回顾本轮文字。点中文翻译可隐藏字幕。右上角「练习设置」可调美音或英音、停顿时长、每日目标和所用服务。

开口后，点「练习目标」下的任意一项可以修正自动勾选。下一轮会沿用修正后的进度。如果重说并替换上一句，那一句的自动判断和手动修改也会一起替换。

## 用一句话练发音

![单词纠音和易混音对比](docs/pronunciation.png)

1. 打开顶部的「发音训练」，可以[选择易混音](docs/pronunciation-studio.png)、用本轮提示，或输入英文单词和短句。比如选 three / free，先听区别，再读 “I would like three tickets, please.”
2. 读完看整句参考分。点一个词，再点音标，可以看中文口型提示、听例词和回听自己说的那段。橙色下划线标出值得重点练的音。没听清的部分会留空。
3. 点「单独练」把这个词读顺，再返回整句点「再练一遍」。可以[查看分差](docs/pronunciation-retry.png)和回听上次录音。独立训练不会发送给 Milo。
4. 在对话中点发音分数也能看详情。若语音转写听错了词，可以点「修改参考句」，用原录音在本机重新评分。原对话和保存的分数保持不变。

评分直接分析录音，固定在本机完成，不需要新密钥。以常见美式读音为参考，只评音素匹配，分数会受噪声、口音与连读影响。详见[评分方法、误差与局限](docs/pronunciation.md)。

## 让 AI 出题

![AI 定制场景预览](docs/scene.png)

- 「切换场景」有咖啡店点单、聊聊周末、酒店入住、机场值机、英语面试、自由对话。窄窗口可以点 Milo 旁边的场景名称。
- 在「AI 定制」选初级、中级或进阶。直接点「随机生成场景」，或输入想演练的具体情境，按 ⌘ Enter 也可生成。例如「我想在国外的商店退一双不合脚的鞋」或「我需要向客户解释延期，请对方接受分两次交付」。
- 模型先安排双方角色和三个口语目标，再准备英文开场、中文翻译和两种示范回答。需要学员主动提问时，Milo 会先用简短招呼让出话轮。插图按情境从本地插画中选取。
- 可以试听、换一版、只保存或保存并开始。「我的场景」保留最近 50 项。移除场景不影响已存的对话。选题、目标判定和语言建议由模型辅助生成，有时会误解人物或语境，可以换一版再练。

## 本地模型与 API

默认都在 Apple 芯片 Mac 上运行，模型准备好后可以断网练习，无需账户或密钥。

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
- 对话录音仅在当前窗口内存保留最近 24 条供回听。结束、切换场景或刷新会清除。每轮文字记录可附带一个发音参考分和一个待练单词。独立发音训练不写入练习记录。
- 使用第三方识别时，对话和需要转写的跟读会把音频发给所选供应商。独立发音训练、单词重练和原录音重新评分无需转写。点击示范、对比或例词时，朗读服务会收到对应文字。
- API Key 可只在本机服务进程内暂存，也可保存到 Mac 钥匙串。模型名、服务地址和音色等非密钥设置在 `~/Library/Application Support/Speakroom/services.json`。密钥不写入项目、浏览器存储和配置文件。
- 生成、识别、播放和测试外部接口均可能计费。模型和配音只用于练习。请用虚构的订单号、证件号和个人信息。

## 构建和运行

项目面向 Apple 芯片 Mac，开发使用 Python 3.12、uv、Node.js 26、pnpm 12 和 Xcode 命令行工具。桌面入口基于 Swift 和 WKWebView，浏览器入口使用相同的 React、TypeScript、FastAPI 服务。

在另一台开发机上，安装这些工具后进入项目目录。首次启动脚本会按锁文件准备依赖，构建前端并下载约 4.0 GiB 的模型，含约 419 MiB 的发音模型。模型文件和依赖未放入 Git。各权重的固定来源与校验值分别在 [模型安装脚本](scripts/models.py) 和 [文件清单](scripts/assets.json)。模型和依赖使用各自的许可。

```sh
./启动口语练习.command
```

浏览器启动方式会保留一个终端窗口，按 Control + C 可停止本机服务。要生成或重建桌面入口，运行以下命令。

```sh
./macos/Build.command
open ./Speakroom.app
```

桌面入口采用本机临时签名，依赖构建时的项目目录，适合本机使用。移动项目后请在新位置重建。它会在退出时停止自己启动的服务，复用浏览器已经启动的服务时会保留原进程。

### 开发与检查

```sh
uv sync --frozen
pnpm install --frozen-lockfile
uv run --frozen python scripts/models.py --check
pnpm build
pnpm test
pnpm test:e2e
uv run --frozen python -m scripts.evaluate_goals
./macos/Build.command
./Speakroom.app/Contents/MacOS/Speakroom --self-test
```

- `pnpm start` 使用已构建的前端和本机模型。开发时可另外运行 `pnpm dev`，Vite 会代理本机 API。
- 浏览器测试使用本机 Chrome、合成语音和 18756 测试端口。Mac 自检使用独立的 WebKit 临时存储与 18757 测试端口。两种测试均不请求真实麦克风。
- [目标判断样例](scripts/evaluate_goals.py)会加载本机对话模型，检查 8 个场景中的 33 条英文回答。每句都对照三个目标，报告完全匹配数并打印差异。这组用例用于开发时比较修改前后的表现。
- 外部接口测试采用模拟 HTTP、事件流和 WebSocket，钥匙串测试使用内存替身，不验证真实账号、计费、网络可达性或 Mac 权限弹窗。
- 本机服务状态见 [健康检查](http://127.0.0.1:8756/api/health)。若没有声音，先点「听一遍」并检查系统输出。若无法录音，请在系统设置的「隐私与安全性 → 麦克风」允许对应应用，浏览器还需允许该网站录音。若模型载入失败，重新运行启动脚本会检查并修复缺失文件。桌面入口启动日志保存在 `.run/mac.log`。

[插画与生成提示词](docs/artwork.md) · [场景配置](scenes.json) · [服务预设](providers.json)
