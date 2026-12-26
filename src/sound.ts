import { serviceVersion, speak } from './api.ts'
import type { Settings } from './practice.ts'

export const targetRate = 16000
const maxSeconds = 45

export function asPcm(chunks: Float32Array[], sourceRate: number) {
  const size = chunks.reduce((n, data) => n + data.length, 0)
  const input = new Float32Array(size)
  let offset = 0
  for (const chunk of chunks) {
    input.set(chunk, offset)
    offset += chunk.length
  }
  const ratio = sourceRate / targetRate
  const result = new Int16Array(Math.min(maxSeconds * targetRate, Math.floor(size / ratio)))
  for (let i = 0; i < result.length; i++) {
    const begin = Math.floor(i * ratio)
    const end = Math.max(begin + 1, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = begin; j < end; j++) sum += input[j]
    result[i] = Math.round(32767 * Math.min(1, Math.max(-1, sum / (end - begin))))
  }
  return result
}

// Use time in audio samples, not animation frames or wall time, to detect pauses.
export class EndOfSpeech {
  elapsed = 0
  private voiced = 0
  private lastVoice = 0
  private noiseFloor = 0.003
  private silence: number

  constructor(silence: number) {
    this.silence = silence
  }

  step(rms: number, duration: number): 'continue' | 'send' | 'silent' {
    this.elapsed += duration
    const threshold = Math.min(0.038, Math.max(0.007, this.noiseFloor * 2.8))
    if (rms >= threshold) {
      this.voiced += duration
      this.lastVoice = this.elapsed
    } else if (this.voiced < 0.14) {
      this.noiseFloor = this.noiseFloor * 0.92 + rms * 0.08
    }
    if (this.elapsed >= maxSeconds) return 'send'
    if (this.voiced < 0.14 && this.elapsed >= 12) return 'silent'
    if (this.silence > 0 && this.voiced >= 0.14 && this.elapsed - this.lastVoice >= this.silence)
      return 'send'
    return 'continue'
  }
}

let context: AudioContext | undefined
let worklet: Promise<void> | undefined

export function unlockAudio() {
  if (!context || context.state === 'closed') {
    context = new AudioContext()
    worklet = undefined
  }
  if (context.state !== 'running') void context.resume().catch(() => {})
  return context
}

type Handlers = {
  level: (volume: number, seconds: number) => void
  finish: (samples: Int16Array<ArrayBuffer>) => void
  failure: (message: string) => void
}

export class Recorder {
  private startTimer?: number
  private stream?: MediaStream
  private source?: MediaStreamAudioSourceNode
  private node?: AudioWorkletNode
  private chunks: Float32Array[] = []
  private closed = false
  private handlers: Handlers
  private rate = 0

  constructor(handlers: Handlers) {
    this.handlers = handlers
  }

  async start(silence: number) {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      throw new Error('请在最新版 Chrome 或 Safari 中打开本机练习地址。')
    }
    const audio = unlockAudio()
    this.startTimer = window.setTimeout(() => this.fail('还没获得麦克风权限，请检查授权提示后再试。'), 25000)
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true },
    })
    if (this.closed) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    this.stream = stream
    this.rate = audio.sampleRate
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.fail('麦克风已断开，请检查设备。'))
    worklet ??= audio.audioWorklet.addModule('/recorder.js').catch((error) => {
      worklet = undefined
      throw error
    })
    await worklet
    await audio.resume()
    if (this.closed) return
    this.source = audio.createMediaStreamSource(stream)
    this.node = new AudioWorkletNode(audio, 'microphone', { numberOfOutputs: 0 })
    this.node.onprocessorerror = () => this.fail('录音中断，请重新开启麦克风。')
    const gate = new EndOfSpeech(silence)
    this.node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (this.closed) return
      this.chunks.push(data)
      let power = 0
      for (const sample of data) power += sample * sample
      const volume = Math.sqrt(power / data.length)
      const decision = gate.step(volume, data.length / audio.sampleRate)
      this.handlers.level(Math.min(1, volume * 6), gate.elapsed)
      if (decision === 'silent') this.fail('没有听到声音，麦克风已关闭。准备好后再试一次。')
      if (decision === 'send') this.finish()
    }
    this.source.connect(this.node)
    window.clearTimeout(this.startTimer)
  }

  finish() {
    if (this.closed || !this.rate) return
    const pcm = asPcm(this.chunks, this.rate)
    this.close()
    if (pcm.length < targetRate / 5) this.handlers.failure('录音太短，请再说一次。')
    else this.handlers.finish(pcm)
  }

  fail(message: string) {
    if (this.closed) return
    this.close()
    this.handlers.failure(message)
  }

  close() {
    this.closed = true
    window.clearTimeout(this.startTimer)
    this.stream?.getTracks().forEach((track) => track.stop())
    this.source?.disconnect()
    this.node?.port.close()
    this.node?.disconnect()
    this.chunks = []
  }
}

export function microphoneMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      if (navigator.userAgent.includes('SpeakroomMac'))
        return '麦克风权限未开启。请在 Mac「系统设置 → 隐私与安全性 → 麦克风」里允许 Speakroom，重新打开应用后再试。'
      return '麦克风权限未开启。请在地址栏的网站设置中允许麦克风，并检查 Mac「系统设置 → 隐私与安全性 → 麦克风」中的浏览器权限。'
    }
    if (error.name === 'NotFoundError') return '没有找到麦克风，请连接输入设备后重试。'
    if (error.name === 'NotReadableError') return '无法使用麦克风，请检查它是否被其他应用占用。'
    return '麦克风启动失败，请检查浏览器的录音权限。'
  }
  return error instanceof Error ? error.message : '无法录音，请重试。'
}

export class Player {
  private controller?: AbortController
  private node?: AudioBufferSourceNode
  private analyser?: AnalyserNode
  private samples = new Float32Array(1024)
  private spoken = new Map<string, AudioBuffer>()
  private samplesCached = 0

  // Keep short, synthesized lines in memory so replaying a correction or
  // shadowing a phrase does not repeatedly call a paid voice service.
  private async line(text: string, settings: Settings, audio: AudioContext, signal: AbortSignal) {
    const key = JSON.stringify([serviceVersion(), settings.speed, settings.voice, text])
    const previous = this.spoken.get(key)
    if (previous) return previous
    const wave = await speak(text, settings, AbortSignal.any([signal, AbortSignal.timeout(55000)]))
    signal.throwIfAborted()
    const buffer = await audio.decodeAudioData(wave)
    signal.throwIfAborted()
    this.samplesCached += buffer.length
    this.spoken.set(key, buffer)
    while (this.spoken.size > 24 || this.samplesCached > 4_000_000) {
      const oldest = this.spoken.keys().next().value!
      this.samplesCached -= this.spoken.get(oldest)!.length
      this.spoken.delete(oldest)
    }
    return buffer
  }

  clearCache() {
    this.spoken.clear()
    this.samplesCached = 0
  }

  level() {
    if (!this.analyser) return 0
    this.analyser.getFloatTimeDomainData(this.samples)
    let power = 0
    for (const sample of this.samples) power += sample * sample
    return Math.min(1, Math.sqrt(power / this.samples.length) * 9)
  }

  stop() {
    this.controller?.abort()
    this.node?.stop()
    this.node = undefined
  }

  async play(content: string | Int16Array | ArrayBuffer, settings: Settings, onStart: () => void) {
    this.stop()
    const controller = new AbortController()
    this.controller = controller
    const audio = unlockAudio()
    let buffer: AudioBuffer
    try {
      if (content instanceof ArrayBuffer) {
        buffer = await audio.decodeAudioData(content)
      } else if (typeof content === 'string') {
        buffer = await this.line(content, settings, audio, controller.signal)
      } else {
        buffer = audio.createBuffer(1, content.length, targetRate)
        const channel = buffer.getChannelData(0)
        for (let i = 0; i < content.length; i++) channel[i] = content[i] / 32768
      }
      if (controller.signal.aborted) return false
      if (audio.state !== 'running') throw new Error('请点击播放按钮，允许浏览器播放声音。')
      const node = audio.createBufferSource()
      node.buffer = buffer
      const analyser = audio.createAnalyser()
      analyser.fftSize = this.samples.length
      this.analyser = analyser
      node.connect(analyser).connect(audio.destination)
      this.node = node
      onStart()
      await new Promise<void>((resolve) => {
        node.onended = () => {
          node.disconnect()
          analyser.disconnect()
          if (this.analyser === analyser) this.analyser = undefined
          resolve()
        }
        node.start()
      })
      if (this.node === node) this.node = undefined
      return !controller.signal.aborted
    } catch (error) {
      if (controller.signal.aborted) return false
      if (error instanceof DOMException && error.name === 'TimeoutError')
        throw new Error('等待朗读超时，请检查语音服务。')
      throw error
    }
  }
}
