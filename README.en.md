<p align="center">
  <img src="public/art/milo.png" width="108" alt="Milo wearing headphones">
</p>

<h1 align="center">Speakroom</h1>

<p align="center"><strong>Practice spoken English on an Apple silicon Mac</strong><br>
<a href="README.md">简体中文</a> · <a href="#quick-start">Quick start</a> · <a href="#local-models-and-optional-apis">Models and APIs</a></p>

Milo plays the other person in an English conversation. Order coffee, check in at a hotel or describe a situation you want to rehearse. Speak a reply, listen to a suggestion and try the difficult words again. The interface, translations and pronunciation tips are in Chinese.

![A practice conversation in Speakroom](docs/conversation.png)

## Quick start

Use a native Apple silicon terminal. Install Xcode Command Line Tools, [uv](https://docs.astral.sh/uv/), [Node.js](https://nodejs.org/) and [pnpm](https://pnpm.io/). The project requires Python 3.12 and was developed using Node.js 26 and pnpm 12. On a Mac with Homebrew, you can install missing tools with `brew install uv node pnpm` and `uv python install 3.12`.

```sh
git clone https://github.com/wenyuanw/Speakroom.git
cd Speakroom
./启动口语练习.command
```

The launcher installs locked dependencies, builds the web interface and downloads about 4.04 GiB of models from Hugging Face and GitHub. It verifies file sizes and SHA-256 digests. Allow additional space for dependencies and build files. After setup you can practice offline without an API key.

Leave the terminal open while using [the practice room](http://127.0.0.1:8756). Press Control+C in that terminal to stop the server. For a desktop window, build the Swift and WKWebView launcher locally. It targets macOS 14 or newer.

```sh
./macos/Build.command
open ./Speakroom.app
```

The ad hoc signed app stores the path to the checkout. Keep that folder and rebuild the app after moving it.

## Your first conversation

1. Select **听一遍** to hear Milo. Click the microphone or press Space, allow microphone access and say “Could I get a latte, please?”
2. Pause for 1.8 seconds to send, press Space to send immediately or press Escape to cancel. A turn can last up to 45 seconds. **连续对话** starts listening again after Milo finishes speaking.
3. Open **开口提示** for an example. Try shadowing at a slower speed. Use **重说这一句** to replace your answer.
4. Select **发音训练**, pick a contrast like *three* and *free*, and record the sentence. Click a word to replay it, see the tongue and lip cues, then try again. [See a comparison of two takes](docs/pronunciation-retry.png).
5. Open **切换场景 → AI 定制** to generate a role-play from an English or Chinese prompt, or try a random situation at your level. [Preview a custom scenario](docs/scene.png).

## Local models and optional APIs

| Task | Local default | Optional services |
| --- | --- | --- |
| Role-play, scenarios and feedback | Qwen3.5 4B, 4-bit MLX | OpenAI, DeepSeek, Qwen, Claude, Gemini, Groq |
| English transcription | Whisper small.en, MLX | OpenAI, Qwen, Groq, ElevenLabs, Deepgram |
| Spoken replies | Kokoro 1.0, ONNX | OpenAI, Qwen, ElevenLabs, Deepgram |
| Pronunciation | HuBERT, wav2vec 2.0 and CMUdict | Always local |

Open **练习设置 → AI 服务** to choose a provider for each task, test it and select **保存并启用**. Custom OpenAI-compatible endpoints are supported. Enabling a remote provider sends it the data needed for its task, such as audio for transcription, text for speech, or scene details and recent conversation for chat. Tests and requests may incur charges. See the [provider guide](docs/services.md) and [presets](providers.json).

Pronunciation scores measure how closely the audio matches the sounds of a reference phrase in American English. Background noise, accents and transcription mistakes can affect them. The scores do not measure fluency or predict exam results. See [scoring and evaluation](docs/pronunciation.md).

## Storage and development

- The server listens on loopback. Each client stores its own settings, scenarios, current conversation and up to 50 finished sessions in local storage. The latest 24 conversation clips stay in memory for replay and are cleared on refresh, scene change or session end.
- Provider settings are shared through `~/Library/Application Support/Speakroom/services.json`. Keys are kept in server memory or optionally stored in the macOS Keychain under `dev.speakroom.api`.
- See the [developer guide](docs/development.md) for tests, troubleshooting and removal. The detailed guides are in Chinese.
- Model weights, installed dependencies and app builds are excluded from Git. See [download sources](scripts/models.py), [checksums](scripts/assets.json) and [artwork notes](docs/artwork.md). Third-party models and libraries retain their respective licenses.
