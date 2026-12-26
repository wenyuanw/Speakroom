import test from 'node:test'
import { drawTopic, topics } from '../src/topics.ts'
import assert from 'node:assert/strict'
import { asPcm, EndOfSpeech } from '../src/sound.ts'
import {
  attention,
  comparison,
  contrasts,
  cues,
  scoreSummary,
  validPhrase,
  wordClip,
  type SpokenWord,
} from '../src/pronunciation.ts'
import {
  isFarewell,
  compareWords,
  completedGoals,
  startSession,
  todaySeconds,
  toggleGoal,
  turnsForContext,
} from '../src/practice.ts'

test('matches words in order, including repetitions and curly apostrophes', () => {
  assert.equal(compareWords("I'd like it, please.", 'I’d like it please!').exact, true)
  assert.deepEqual(
    compareWords('a very very hot tea', 'A very hot tea.')
      .words.filter((w) => !w.matched)
      .map((w) => w.word),
    ['very'],
  )
  assert.equal(compareWords('a small latte', 'a small iced latte').exact, false)
})

const focus: SpokenWord = {
  text: 'three',
  score: 67,
  start: 20,
  stop: 300,
  focus: 0,
  phones: [{ ipa: 'θ', heard: 'f', quality: 'practice' }],
}

test('the saved summary contains only a grade and a reliable practice word', () => {
  const unscored = { ...focus, text: 'unknown', score: null, phones: [] }
  const lower = { ...focus, text: 'one', score: 55, phones: [] }
  const result = { score: 78, words: [unscored, lower, focus], reason: '' }
  assert.equal(attention(result.words), 2)
  const improved = { ...focus, score: 98, phones: [{ ipa: 'θ', quality: 'clear' as const }] }
  const retry = [unscored, lower, improved]
  assert.equal(attention(retry), 1)
  assert.equal(attention(retry, result.words), 2)
  assert.equal(attention([unscored, { ...lower, phones: focus.phones }, improved], result.words), 1)
  assert.deepEqual(scoreSummary(result), { score: 78, practice: 'three' })
  assert.equal(scoreSummary({ ...result, score: null }), undefined)
  assert.equal(JSON.stringify(scoreSummary({ ...result, words: [lower] })), '{"score":78}')
})

test('word playback cuts a faded copy within the original recording', () => {
  const pcm = new Int16Array(330).fill(900)
  const sample = wordClip(pcm, focus)!
  assert.equal(sample.length, 280)
  assert.equal(sample[0], 0)
  assert.equal(sample[80], 900)
  assert.equal(sample.at(-1), 0)
  assert.equal(pcm[20], 900)
  for (const [start, stop] of [
    [null, 50],
    [10, null],
    [-5, 8],
    [10, 10],
    [2, 331],
  ]) {
    assert.equal(wordClip(pcm, { ...focus, start, stop }), undefined)
  }
})

test('contrast audio starts with the target sound and all reference phones have physical cues', () => {
  const ipa =
    'ɑ æ ʌ ɔ aʊ aɪ b tʃ d ð ɛ ɝ eɪ f ɡ h ɪ i dʒ k l m n ŋ oʊ ɔɪ p ɹ s ʃ t θ ʊ u v w j z ʒ ə ɚ'.split(' ')
  assert.deepEqual(Object.keys(cues).sort(), ipa.sort())
  for (const sound of ipa) {
    assert.match(cues[sound][0], /^[a-z]+$/)
    assert.match(cues[sound][1], /[\u4e00-\u9fff]/)
  }
  for (const [a, from, b, to, phrase] of contrasts) {
    assert.ok(cues[from] && cues[to] && validPhrase(phrase))
    const forward = comparison({ ipa: from, heard: to, quality: 'practice' })
    const reverse = comparison({ ipa: to, heard: from, quality: 'practice' })
    assert.ok(forward)
    assert.notEqual(a, b)
    assert.deepEqual(reverse, forward.toReversed())
  }
  assert.deepEqual(comparison(focus.phones[0]), ['three', 'free'])
  assert.equal(comparison({ ipa: 'θ', quality: 'uncertain' }), undefined)
  for (const invalid of ['123', 'I have 3 bags', '中文', '']) assert.equal(validPhrase(invalid), false)
  assert.ok(validPhrase('I’d like a café latte, please.'))
})

test('resamples to clipped, 16-bit 16kHz PCM and limits length', () => {
  for (const rate of [48000, 44100, 16000]) {
    const pcm = asPcm([new Float32Array(rate).fill(1.5), new Float32Array(rate).fill(-2)], rate)
    assert.equal(pcm.length, 32000)
    assert.equal(pcm[99], 32767)
    assert.equal(pcm[31999], -32767)
  }
  assert.equal(asPcm([new Float32Array(16000 * 50)], 16000).length, 16000 * 45)
})

test('automatic speech end tolerates pauses, times out on silence, allows manual sends', () => {
  const auto = new EndOfSpeech(1.8)
  assert.equal(auto.step(0.005, 1), 'continue')
  assert.equal(auto.step(0.05, 0.3), 'continue')
  assert.equal(auto.step(0.002, 1.4), 'continue')
  assert.equal(auto.step(0.06, 0.5), 'continue')
  assert.equal(auto.step(0.001, 1.9), 'send')
  assert.equal(new EndOfSpeech(1.8).step(0, 12), 'silent')
  const manual = new EndOfSpeech(0)
  manual.step(0.04, 1)
  assert.equal(manual.step(0, 4), 'continue')
  assert.equal(manual.step(0.05, 40), 'send')
})

test('retry never leaks the previous attempt back into the context', () => {
  const now = new Date(2026, 11, 26, 9)
  const session = startSession('cafe', 'easy')
  for (let i = 0; i < 16; i++)
    session.turns.push({
      id: String(i),
      human: 'Hello ' + i,
      seconds: 2,
      at: now.getTime() - (i < 10 ? 86400000 : 0),
      answer: {
        en: 'Hi',
        zh: '你好',
        hint: 'Thanks',
        hintZh: '谢谢',
        note: '',
        better: '',
        completed: i === 15 ? [1, 2] : [1],
      },
    })
  const context = turnsForContext(session, true)
  assert.equal(context.length, 12)
  assert.equal(context.at(-1)?.human, 'Hello 14')
  assert.equal(turnsForContext(session, false).at(-1)?.human, 'Hello 15')
  assert.deepEqual([...completedGoals(session.turns.slice(0, -1))], [1])
  assert.equal(todaySeconds([session], now), 12)
})

test('a spoken goodbye pauses hands-free listening without matching a topic about goodbyes', () => {
  for (const phrase of ['Goodbye!', 'Thanks, bye.', 'See you later!', 'That’s all for today.']) {
    assert.equal(isFarewell(phrase), true)
  }
  assert.equal(isFarewell('How do I say goodbye in Spanish?'), false)
  assert.equal(isFarewell('I hope to see you at the beach.'), false)
})

test('a goal correction wins over late feedback, but can be earned again and undone by a retry', () => {
  const first = {
    id: 'first',
    at: 1,
    seconds: 2,
    human: 'I would like a coffee.',
    answer: { en: 'Size?', zh: '', hint: '', hintZh: '', better: '', note: '', completed: [1, 3] },
  }
  const second = { ...first, id: 'second', human: 'A medium one, please.' }
  const corrected = toggleGoal(toggleGoal([first, second], 3), 2)
  corrected[1].answer = { ...second.answer, note: 'OK', completed: [1, 3] }
  assert.deepEqual([...completedGoals(corrected)], [1, 2])
  assert.deepEqual([...completedGoals(corrected.slice(0, -1))], [1, 3])
  assert.deepEqual([...completedGoals([...corrected, { ...second, id: 'third' }])], [1, 2, 3])
  assert.deepEqual(toggleGoal([], 1), [])
})

test('surprise topics vary by level, do not repeat immediately and fit the model input', () => {
  const all = Object.values(topics).flat()
  assert.equal(new Set(all).size, all.length)
  for (const level of ['easy', 'normal', 'challenge'] as const) {
    for (const example of topics[level]) {
      assert.ok(example.length >= 2 && example.length <= 200)
      const next = drawTopic(level, example)
      assert.notEqual(next, example)
      assert.ok(topics[level].includes(next))
    }
  }
})
