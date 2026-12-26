// Invoked by the locally built Mac app with an isolated, ephemeral WKWebsiteDataStore.
// No input hardware is opened. Speakroom's permission delegate denies it in this mode.
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, detail, deadline = 12000) {
  const start = performance.now()
  while (!check()) {
    if (performance.now() - start > deadline) {
      throw new Error(detail + ' — ' + document.querySelector('.stage-notice')?.innerText)
    }
    await wait(80)
  }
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
navigator.mediaDevices.getUserMedia = async () => {
  const ctx = new AudioContext()
  await ctx.resume()
  const dest = ctx.createMediaStreamDestination()
  const source = ctx.createBufferSource()
  source.buffer = await ctx.decodeAudioData(sample)
  source.connect(dest)
  track = dest.stream.getAudioTracks()[0]
  const stop = track.stop.bind(track)
  track.stop = () => { stop(); void ctx.close() }
  source.start(ctx.currentTime + 0.5)
  return dest.stream
}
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
return book.current.turns[0].answer.en
