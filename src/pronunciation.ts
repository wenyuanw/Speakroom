/** Pronunciation results carry no recorded samples. Times are 16 kHz sample indices. */
export type Phone = {
  ipa: string
  quality: 'clear' | 'practice' | 'uncertain'
  heard?: string
}
export type SpokenWord = {
  text: string
  score: number | null
  start: number | null
  stop: number | null
  phones: Phone[]
  focus: number
}
export type Assessment = {
  score: number | null
  reason: string
  words: SpokenWord[]
}
export type ScoreSummary = { score: number; practice?: string }

export function attention(words: SpokenWord[], previous?: SpokenWord[]) {
  // Prefer a reliable sound-level cue over an unaligned word.
  const priority = (i: number) => {
    const word = words[i]
    if (word.score === null) return word.phones.length ? 400 : 500
    if (word.phones.some((p) => p.quality === 'practice')) return word.score
    // When the highlighted pronunciation improves, keep the same word and
    // audio available for comparison. Use position for repeated words.
    const last = previous?.[i]
    if (last?.text === word.text && last.phones.some((p) => p.quality === 'practice'))
      return 110 + (last.score ?? 100)
    return 220 + word.score
  }
  return words.reduce((best, _, i) => (priority(i) < priority(best) ? i : best), 0)
}

export function scoreSummary(result: Assessment): ScoreSummary | undefined {
  if (result.score === null) return
  const focus = result.words[attention(result.words)]
  const practice = focus?.phones.some((p) => p.quality === 'practice') ? focus.text : undefined
  return { score: result.score, practice }
}

export function wordClip(pcm: Int16Array, word: SpokenWord) {
  if (
    word.start === null ||
    word.stop === null ||
    word.start < 0 ||
    word.stop <= word.start ||
    word.stop > pcm.length
  )
    return
  const copy = pcm.slice(word.start, word.stop)
  // Fade the cut edges over 5 ms so an isolated word won't click.
  const fade = Math.min(80, Math.floor(copy.length / 2))
  for (let i = 0; i < fade; i++) {
    copy[i] = Math.round((copy[i] * i) / fade)
    copy[copy.length - 1 - i] = Math.round((copy[copy.length - 1 - i] * i) / fade)
  }
  return copy
}

// One short, actionable physical cue and a word containing that sound.
export const cues: Record<string, [string, string]> = {
  ɑ: ['hot', '放松下巴，嘴巴张大一些，舌头放低、稍向后收，双唇自然展开。'],
  ɔ: ['law', '舌头稍向后收，嘴唇轻轻拢圆，保持口型发声。'],
  æ: ['cat', '嘴角稍向两边拉，下巴放低，舌尖轻靠下齿，发一个开口较大的音。'],
  ʌ: ['cup', '舌头放在口腔中间稍低的位置，嘴唇放松，用短促有力的一拍发出。'],
  ə: ['about', '轻读这个音。嘴唇和舌头都放松，短短带过，别在这里停顿。'],
  aʊ: ['now', '先张嘴发音，再一边收小嘴巴一边拢圆嘴唇，连成一拍。'],
  aɪ: ['time', '先张大嘴，接着把舌头向前上方抬，嘴巴慢慢收小，连成一拍。'],
  ɛ: ['bed', '舌头靠前，嘴巴自然半开，嘴角略向两侧展开。'],
  ɝ: ['bird', '舌身稍向后收，舌尖悬空，嘴唇略往前送，带着卷舌感发一个重读元音。'],
  ɚ: ['teacher', '轻轻收拢舌身，舌尖别碰上腭，短促带过词尾的卷舌音。'],
  eɪ: ['day', '从半开的口型开始，舌头往前上方移动，嘴巴略收小，一口气滑过去。'],
  ɪ: ['sit', '舌头稍向前抬，嘴角放松，嘴巴比发 /i/ 时稍开，声音短而松。'],
  i: ['seat', '嘴角轻轻向两边拉，舌面向前抬高，保持清晰的元音再收尾。'],
  oʊ: ['go', '从轻微圆唇开始，慢慢收小唇口，舌头向后上方抬，连成一拍。'],
  ɔɪ: ['boy', '先把嘴唇拢圆，接着放开嘴角、抬起舌面，连起来读。'],
  ʊ: ['book', '嘴唇略圆，舌身往后抬一些，放松、短促地发音。'],
  u: ['food', '舌身向后上方抬，嘴唇向前拢圆，保持这个口型把音发清楚。'],
  b: ['blue', '双唇闭合再轻轻打开，带一点声带振动。收尾时别加元音。'],
  p: ['pen', '先闭紧双唇再松开，声带不振动。若在词尾，合唇收住即可。'],
  d: ['day', '舌尖轻抵上齿后面的凸起，再松开让气流出来，带一点声带振动。'],
  t: ['tea', '舌尖轻抵上齿后面的凸起，短暂挡住气流，声带保持放松。词尾别多加元音。'],
  ɡ: ['go', '舌根抬起贴住口腔后上方，再松开，发音时带一点声带振动。'],
  k: ['key', '用舌根短暂挡住口腔后部的气流，再放开，声带不振动。'],
  tʃ: ['chair', '舌尖在上齿后稍靠里处先挡住气流，再让气从窄缝里冲出，连成一个音。'],
  dʒ: ['job', '舌尖抬到上齿后方，先挡住气流再缓缓放开，同时让声带振动。'],
  θ: ['think', '舌尖轻轻伸到上下门牙之间，让气流从舌尖和牙齿间吹过，喉咙不振动。'],
  ð: ['this', '舌尖轻触上门牙下沿，让气流从缝隙中通过，同时感受喉咙的振动。'],
  f: ['fine', '上门牙轻碰下唇，让气流从缝里吹出来，喉咙不振动。'],
  v: ['very', '上门牙轻碰下唇，缓缓送气，手指轻搭喉咙时应能感觉到振动。'],
  h: ['hello', '先摆好后面元音的口型，喉咙放松，像对着镜子哈气一样轻轻送气。'],
  l: ['light', '舌尖抵住上齿后的小凸起，让声音从舌头两侧出来。词尾时舌后部也略抬高。'],
  ɹ: ['right', '舌身略向后收，舌尖悬空，别碰上腭。双唇微微向前送，持续发声。'],
  m: ['map', '双唇闭合，让声音从鼻腔出来，感觉嘴唇轻微振动。'],
  n: ['no', '舌尖贴住上齿后方，嘴唇自然张开，让声音从鼻腔出来。'],
  ŋ: ['sing', '舌尖放低，舌根抬起贴住口腔后上方，让气流从鼻腔出来。词尾不用再补一个 /ɡ/。'],
  s: ['see', '舌尖靠近下齿，舌面和上齿后方留一条窄缝，持续送气，声带不振动。'],
  z: ['zoo', '上下牙齿靠近，气流从舌面上方的窄缝通过，同时让声带振动。'],
  ʃ: ['shop', '嘴唇略向前拢，舌面抬起、稍向后收，像提醒别人安静一样持续送气。'],
  ʒ: ['vision', '嘴唇微圆，舌面抬高，气流从舌头上方的窄缝通过，同时让声带振动。'],
  w: ['we', '先把双唇向前拢圆，舌后部抬高，随即放开双唇滑向下一个音。'],
  j: ['yes', '舌面向前上方抬，靠近上腭但别碰上，快速滑向下一个元音。'],
}

export function validPhrase(text: string) {
  return /[a-z]/i.test(text) && !/[^a-zA-ZÀ-ÖØ-öø-ÿ ,.?!“”‘’'"\-–—:;()]/.test(text)
}

/** Put the intended sound first. Use a minimal pair if there is one,
 * otherwise give the learner the two familiar example words. */
export function comparison(phone: Phone): [string, string] | undefined {
  if (!phone.heard) return
  for (const [a, from, b, to] of contrasts) {
    if (from === phone.ipa && to === phone.heard) return [a, b]
    if (from === phone.heard && to === phone.ipa) return [b, a]
  }
  const a = cues[phone.ipa]?.[0]
  const b = cues[phone.heard]?.[0]
  if (a && b && a !== b) return [a, b]
}

export const contrasts = [
  ['three', 'θ', 'free', 'f', 'I would like three tickets, please.'],
  ['ship', 'ɪ', 'sheep', 'i', 'The ship is here.'],
  ['light', 'l', 'right', 'ɹ', 'Turn right at the next light.'],
  ['vest', 'v', 'west', 'w', 'The store is on the west side.'],
  ['bad', 'æ', 'bed', 'ɛ', 'The bed is by the window.'],
  ['cheap', 'tʃ', 'sheep', 'ʃ', 'Is there a cheap flight today?'],
  ['seat', 'i', 'sit', 'ɪ', 'Can I sit in this seat?'],
  ['fan', 'f', 'van', 'v', 'Can you turn on the fan?'],
  ['ice', 's', 'eyes', 'z', 'Can I have some ice?'],
  ['thin', 'θ', 'tin', 't', 'The paper is very thin.'],
  ['pull', 'ʊ', 'pool', 'u', 'When does the pool open?'],
  ['thank', 'θ', 'tank', 't', 'Thank you for your help.'],
] as const
