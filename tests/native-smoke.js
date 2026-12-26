// Invoked by the locally built Mac app with an isolated, ephemeral WKWebsiteDataStore.
// No input hardware is opened. Speakroom's permission delegate denies it in this mode.
let captureStatus = ''
async function until(check, detail, deadline = 12000) {
  if (check()) return
  // WebKit can coalesce timers in a background window. Observe UI changes
  // directly, including the short transition through an active recording.
  await new Promise((resolve, reject) => {
    const checkNow = () => {
      if (check()) { cleanup(); resolve() }
    }
    const observer = new MutationObserver(checkNow)
    observer.observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true })
    const poll = setInterval(checkNow, 200)
    const timeout = setTimeout(() => {
      cleanup()
      const stage = document.querySelector('dialog') ?? document.querySelector('.stage-notice')
      reject(new Error(detail + ' — ' + captureStatus + ' — ' + stage?.innerText.slice(-300)))
    }, deadline)
    function cleanup() {
      observer.disconnect()
      clearInterval(poll)
      clearTimeout(timeout)
    }
  })
}
const find = (selector) => document.querySelector(selector)
await until(() => find('h1')?.innerText.includes('What can I get') && find('.primary'), 'missing practice stage')
if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia ||
    !window.AudioContext || !window.AudioWorkletNode || !window.TextDecoderStream ||
    !AbortSignal.any) throw new Error('missing voice APIs')
find('.swap').click()
await until(() => document.querySelectorAll('dialog[open] .scene-option').length === 6, 'missing scenes')
find('dialog button[aria-label="关闭"]').click()
await until(() => !find('dialog'), 'dialog did not close')
find('.level-tag').click()
await until(() => find('.level-picker .speed-list'), 'missing level picker')
find('.level-picker .speed-list button:nth-child(2)').click()
await until(() => find('.level-tag').innerText.includes('中级'), 'unable to switch difficulty')
if (find('.stage').scrollWidth > find('.stage').clientWidth) throw new Error('stage overflow')

const profile = await fetch('/api/services')
if (profile.headers.get('x-speakroom-test') !== '1') throw new Error('test service required')
find('.config').click()
await until(()=>find('.prefs-nav'), 'missing settings')
find('.prefs-nav button:last-child').click()
await until(()=>document.querySelectorAll('.kind').length===3, 'missing service editor')
const provider = find('.connection select')
provider.value='elevenlabs'
if(provider.value)throw new Error('speech-only service offered for dialogue')
provider.value='deepseek'
provider.dispatchEvent(new Event('change',{bubbles:true}))
await until(()=>find('.model-row input')?.value.includes('deepseek'),'provider preset missing')
find('dialog button[aria-label="关闭"]').click()
await until(()=>!find('dialog'),'unable to exit service editor')

const tts = await fetch('/api/speak', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({text: 'Could I get a latte, please?', voice: 'am_michael', speed: 0.92})
})
if (!tts.ok) throw new Error('voice unavailable')
const sample = await tts.arrayBuffer()
let track
let micContext
let requestCount = 0
const openSyntheticStream = async () => {
  // The simulated hardware clock lives for the self-test. Each request still
  // produces a fresh stream and the app must release each track.
  const ctx = micContext ??= new AudioContext()
  const call = ++requestCount
  captureStatus = 'input ' + call + ' resume ' + ctx.state
  await ctx.resume()
  captureStatus = 'input ' + call + ' decoding'
  const dest = ctx.createMediaStreamDestination()
  const source = ctx.createBufferSource()
  source.buffer = await ctx.decodeAudioData(sample.slice(0))
  source.connect(dest)
  track = dest.stream.getAudioTracks()[0]
  source.onended = () => source.disconnect()
  source.start(ctx.currentTime + 0.5)
  captureStatus = 'input ' + call + ' delivered ' + ctx.state
  return dest.stream
}
// Hold the test adapter for the lifetime of this isolated page. Assigning a
// method to a temporary WebKit MediaDevices wrapper can lose the override
// between recordings if the wrapper is collected.
Object.defineProperty(navigator, 'mediaDevices', {
  value: Object.freeze({ getUserMedia: openSyntheticStream }),
})
// Silence test output locally, leaving the system volume and other apps alone.
const original = AnalyserNode.prototype.connect
AnalyserNode.prototype.connect = function (destination) {
  const silent = this.context.createGain()
  silent.gain.value = 0
  original.call(this, silent)
  silent.connect(destination)
  return destination
}
// A background test window is normally hidden. Assert our actual test stream
// is installed before simulating foreground visibility for the practice UI.
if (document.hidden) Object.defineProperty(document, 'hidden', { value: false })
find('.primary').click()
await until(() => find('.primary.record'), 'recorder did not start')
await until(() => find('.my-line')?.innerText.toLowerCase().includes('latte'), 'recognition or turn failed', 28000)
if (track.readyState !== 'ended') throw new Error('input track still active')
await until(() => find('.mascot.speaking'), 'no audio response')
await until(() => find('.feedback .meaning'), 'feedback unavailable')
const book = JSON.parse(localStorage.getItem('speakroom.v1.book'))
if (book.current.turns.length !== 1 || book.current.turns[0].answer.completed.length !== 1) {
  throw new Error('turn/goal not saved')
}
await until(() => /发音\s*\d+/.test(find('.feedback .score-link')?.innerText ?? ''), 'no local score')
find('.feedback .score-link').click()
await until(() => find('dialog .score-ring span') && find('.word-picker button'), 'missing pronunciation details')
const score = find('dialog .score-ring span').innerText
const word = [...document.querySelectorAll('.word-picker button')].find(el => /latte/i.test(el.innerText))
if (!word) throw new Error('missing expected word')
word.click()
await until(() => /latte/i.test(find('.word-heading strong')?.innerText ?? '') && find('.phone-tip p'), 'word feedback failed')
// A word can finish between two timer ticks in a background WebKit window.
// Observe the actual Web Audio start, not a transient icon or a timeout.
const startBuffer = AudioBufferSourceNode.prototype.start
let replayed = false
AudioBufferSourceNode.prototype.start = function (...args) {
  const result = startBuffer.apply(this, args)
  if (this.buffer?.sampleRate === 16000 && this.buffer.getChannelData(0).some(sample => Math.abs(sample) > 0.001)) {
    replayed = true
  }
  return result
}
const replay = find('.word-audio [aria-label="听我的发音"]')
if (!replay) throw new Error('no clip for latte')
replay.click()
await until(() => replayed, 'no word playback', 4000)
AudioBufferSourceNode.prototype.start = startBuffer
find('dialog button[aria-label="关闭"]').click()
await until(() => !find('dialog'), 'unable to leave correction')
find('nav [aria-label="发音训练"]').click()
await until(() => find('.studio .practice-example'), 'missing pronunciation studio')
find('.studio form button[type="button"]').click()
await until(() => find('#self-phrase').value, 'hint missing')
const input = find('#self-phrase')
Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Could I get a latte, please?')
input.dispatchEvent(new Event('input', { bubbles: true }))
await until(() => !find('.studio button[type="submit"]').disabled, 'unable to practice this sentence')
find('.studio button[type="submit"]').click()
await until(() => find('.take-controls .button'), 'no practice action')
if (navigator.mediaDevices.getUserMedia !== openSyntheticStream) throw new Error('test input unavailable')
find('.take-controls .button').click()
await until(() => find('.shadow-meter') || find('dialog .score-ring'), 'practice recorder did not start')
await until(() => find('dialog .score-ring span') && find('.phone-tip'), 'practice score missing')
if (requestCount !== 2 || track.readyState !== 'ended') throw new Error('second input track still active')
const firstDrillScore = find('dialog .score-ring span').innerText
find('.take-controls .button').click()
await until(() => find('dialog .score-delta') && find('dialog .word-score span'), 'practice comparison missing')
if (requestCount !== 3 || track.readyState !== 'ended') throw new Error('third input track still active')
if (!find('.word-audio [aria-label="听上次这个词"]')) throw new Error('missing previous word clip')
await micContext.close()
if (JSON.parse(localStorage.getItem('speakroom.v1.book')).current.turns.length !== 1) {
  throw new Error('pronunciation drill was sent to the conversation')
}
return book.current.turns[0].answer.en + ' | conversation ' + score + ', drill ' + firstDrillScore + ', repeat ' + find('dialog .score-ring span').innerText
