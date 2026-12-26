// AudioWorklet runs outside the UI thread. Only pass mono PCM to the owning page.
class MicrophoneProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(1024)
    this.position = 0
  }
  process(inputs) {
    const data = inputs[0]?.[0]
    if (!data) return true
    for (let i = 0; i < data.length; i++) {
      this.buffer[this.position++] = data[i]
      if (this.position === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.position = 0
        this.buffer = new Float32Array(1024)
      }
    }
    return true
  }
}
registerProcessor('microphone', MicrophoneProcessor)
