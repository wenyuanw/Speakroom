# API 设置与数据流

在「练习设置 → AI 服务」分别选择服务商。预设会填入模型名称和常用音色，可以按自己账号支持的型号修改。更换同一服务的模型无需重新输入密钥。服务商或基础地址不同，密钥也分别管理。

![在本机服务、DeepSeek 和 OpenAI 之间组合](services.png)

## 按使用习惯组合

| 需求 | 对话与出题 | 语音识别 | 英文朗读 |
| --- | --- | --- | --- |
| 无需配置，随时离线练习 | 本机 Qwen | 本机 Whisper | 本机 Kokoro |
| 想试试不同模型的场景和表达建议 | DeepSeek、百炼或其他对话模型 | 本机 | 本机 |
| 只想换个合成声音 | 本机 | 本机 | ElevenLabs、Deepgram 等 |
| 使用支持三项能力的同一家服务 | OpenAI 或百炼 | 同左 | 同左 |

「测试连接」会发送一个简短问候请求，或一条预置的合成英语录音。「测试并试听」会合成演示短句。测试成功表示这个接口能处理该样例。场景生成还需要模型遵循多行结构、理解中英两种语言，建议保存后试一下「AI 定制」。

切换服务后须点「保存并启用」。选择「全部用本机」后也须保存，会保留已存密钥。要移除密钥，点「管理密钥 → 删除 → 确认删除」，使用这把密钥的功能会立即切回本机。

## 服务商和接口

| 选项 | 本项目使用的接口及预设 | 官方资料 |
| --- | --- | --- |
| OpenAI | 对话 `gpt-5-mini`，识别 `gpt-transcribe`，朗读 `gpt-realtime-2.1-mini` | [对话](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) · [转写](https://developers.openai.com/api/docs/guides/speech-to-text/) · [语音](https://developers.openai.com/api/docs/guides/text-to-speech/) |
| DeepSeek | 对话 `deepseek-flash`，预设关闭思考模式以缩短等待 | [对话 API](https://api-docs.deepseek.com/) · [思考模式](https://api-docs.deepseek.com/guides/thinking_mode/) |
| 阿里云百炼 · 千问 | 对话 `qwen-plus`，语音识别 `qwen3-asr-flash`，朗读 `qwen3-tts-flash`，音色 `Cherry` | [对话](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope) · [识别](https://help.aliyun.com/zh/model-studio/qwen-asr-api-reference) · [朗读](https://help.aliyun.com/zh/model-studio/qwen-tts-api) |
| Anthropic · Claude | 对话 `claude-haiku-4-5`，通过 Messages API 发送系统指令和历史消息 | [Messages API](https://platform.claude.com/docs/en/api/messages/create) |
| Google · Gemini | 对话 `gemini-helium`，通过兼容端点调用 | [OpenAI 兼容接口](https://ai.google.dev/gemini-api/docs/openai) |
| Groq | 对话 `openai/gpt-oss-20b`，识别 `whisper-large-v3-turbo` | [模型](https://console.groq.com/docs/models) · [转写](https://console.groq.com/docs/speech-to-text) |
| ElevenLabs | 识别 `scribe_v2`，朗读 `eleven_multilingual_v2`，音色可填账号有权使用的 Voice ID | [识别](https://elevenlabs.io/docs/api-reference/speech-to-text/convert) · [朗读](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) |
| Deepgram | 识别 `nova-3`，朗读 `aura-2-thalia-en`，音色由模型名称决定 | [识别](https://developers.deepgram.com/docs/pre-recorded-audio) · [朗读](https://developers.deepgram.com/docs/text-to-speech) |

- OpenAI 的 Realtime 预设通过 [WebSocket](https://developers.openai.com/api/docs/guides/realtime-websocket) 发送一次独立的 [音频回复请求](https://developers.openai.com/api/docs/guides/realtime-conversations)，只提交待朗读文字。生成式声音可能改变措辞。需要精确逐句跟读时可选本机 Kokoro。仅在使用普通语音合成模型时才走 `/audio/speech`。
- 百炼默认使用 `https://dashscope.aliyuncs.com`。按所在地域或业务空间修改为对应的服务域名，不带路径。转写通过兼容端点传入音频，朗读使用百炼的原生流式接口。
- 接口可用性、账号权限、模型下线时间和资费以供应商为准。预设集中于 [providers.json](../providers.json)。本项目在本机模拟服务中做了协议和流程测试，没有用真实付费账号对所有供应商实测。

## 自定义 OpenAI 兼容服务

选择「自定义 · OpenAI 兼容」，填写包含版本前缀的基础地址，例如 `https://your-provider.example/v1` 或 `http://127.0.0.1:1234/v1`。不用填最后的操作路径。要求使用 HTTPS，回环地址也允许 HTTP。本机免鉴权服务可以留空 API Key。不要把密钥、查询参数或用户名密码放进地址、模型名或音色栏。

| 功能 | 自动追加的路径 | 需要支持的格式 |
| --- | --- | --- |
| 对话与出题 | `/chat/completions` | 支持 `messages` 和 `stream: true`，返回 SSE 数据或标准 JSON 对话结果 |
| 识别 | `/audio/transcriptions` | multipart 表单上传 `file`、`model`、`language`，返回带 `text` 的 JSON |
| 朗读 | `/audio/speech` | JSON 包含 `input`、`model`、`voice`、`response_format`，直接返回 MP3 或 WAV 音频 |

程序只向你选择的地址发请求，兼容服务使用 Bearer 鉴权。HTTP 请求不自动跟随重定向。请填写最终可用的接口地址。自建服务是否会进一步转发数据取决于其配置。

## 麦克风、历史和费用

| 操作 | 发给所选服务的数据 |
| --- | --- |
| 生成场景 | 选题描述、难度、练习指令。换一版还会包含上次开场。每次通常有两次对话模型请求 |
| 对话、跟读提示或表达建议 | 录音结束后，识别服务接收本句音频。取消录音不会提交。跟读结果默认留在练习窗口 |
| 发音评分与修改参考句 | 本机评分服务处理音频和参考文字。对话原声不会为评分再次转写。修改参考句只对当前练习有效 |
| 单独练词、顶部「发音训练」、按对话原话重练 | 录音只供本机评分和回放。不会请求语音识别或对话模型 |
| 发送回答 | 对话模型收到场景、目标、难度、最近最多 12 轮文字和本句转写。切换对话供应商后，继续当前练习也会携带此前上下文 |
| 朗读、慢速示范、例词或易混音对比 | 语音合成服务收到要朗读的文字。本轮重复听同一句会优先使用内存缓存，改语速、音色或服务配置可能再次计费。选择外部朗读时，进入独立发音训练或练词不会自动朗读 |
| 回听自己的录音 | 在当前窗口播放原始录音，不发给任何朗读服务 |

若只想将新对话交给另一家服务，请先「结束练习」，再修改设置。启用连续对话后，每次自动结束录音也会使用所选接口。取消等待可以阻止后续步骤，已经提交的请求仍可能产生费用。

## 保存密钥和排查

- 勾选「将密钥保存在 Mac 钥匙串」使用系统钥匙串服务项 `dev.speakroom.api`。取消勾选后，密钥在本机服务退出时失效，服务选择仍会保留。如果已有保存的密钥，临时密钥只在本次运行中覆盖它。
- 需要从钥匙串读取或更新密钥时，系统可能要求授权。若只想临时体验，可以取消勾选。页面不会回填已保存的密钥。
- 401 通常需要核对密钥，403 可检查地区和模型权限，404 检查基础地址或模型名，429 检查额度及请求频率。连接失败时，也可先用「全部用本机」继续练习。
- 设置变更后，其他窗口发往新服务的旧请求会被阻止。看到提示时，请更新到最新设置，确认处理方式后再开麦。
