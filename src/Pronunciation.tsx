import { useState } from 'react'
import { AudioLines, ChevronRight, Info, Lightbulb, Mic, Square, Volume2 } from 'lucide-react'
import { attention, comparison, cues, wordClip, type Assessment, type SpokenWord } from './pronunciation.ts'
import type { Practice } from './usePractice.ts'

export type Pair = { pcm: Int16Array<ArrayBuffer>; result: Assessment }
export type Drill = { word: SpokenWord; clip?: Int16Array<ArrayBuffer> }

export function SoundButton({
  p,
  id,
  clip,
  label,
  slow = false,
}: {
  p: Practice
  id: string
  clip: string | Int16Array
  label: string
  slow?: boolean
}) {
  const playing = p.sound === id
  return (
    <button
      type="button"
      className={'sound-link' + (playing ? ' on' : '')}
      aria-label={playing ? '停止播放' : label}
      title={playing ? '停止播放' : label}
      onClick={() =>
        void p.play(id, clip, slow ? { ...p.settings, speed: Math.min(0.85, p.settings.speed) } : p.settings)
      }
    >
      {playing ? (
        <Square size={14} fill="currentColor" />
      ) : typeof clip === 'string' ? (
        <Volume2 size={16} />
      ) : (
        <AudioLines size={16} />
      )}
      {playing ? '停止播放' : label}
    </button>
  )
}

export function ScoreHero({
  result,
  previous,
  baseline = '上次',
  wordOnly,
}: {
  result: Assessment
  previous?: number
  baseline?: '句中' | '上次'
  wordOnly: boolean
}) {
  const { score, words } = result
  const diff = score !== null && previous !== undefined ? score - previous : undefined
  const graded = words.filter((w) => w.score !== null).length
  const practice = words.filter((w) => w.phones.some((phone) => phone.quality === 'practice')).length
  return (
    <div
      className={'score-hero ' + (score === null ? 'unrated' : score >= 85 ? 'high' : 'warm')}
      role="status"
    >
      {score !== null && (
        <div className="score-ring" aria-label={'发音参考分 ' + score + ' 分'}>
          <svg viewBox="0 0 88 88" aria-hidden="true">
            <circle cx="44" cy="44" r="39" />
            <circle
              className="score-arc"
              cx="44"
              cy="44"
              r="39"
              pathLength={100}
              strokeDasharray={score + ' 100'}
            />
          </svg>
          <span>{score}</span>
        </div>
      )}
      <div className="grade-summary">
        <div>
          <strong>{score === null ? '本次暂不评分' : '发音参考分'}</strong>
          {diff !== undefined && (
            <span className={'score-delta' + (diff < 0 ? ' lower' : '')}>
              {diff === 0
                ? '与' + baseline + '持平'
                : '比' + baseline + ' ' + (diff > 0 ? '+' : '') + diff + ' 分'}
            </span>
          )}
        </div>
        <p>
          {score === null
            ? result.reason
            : wordOnly
              ? practice
                ? '听听标出的音，再读一次。'
                : '对照示范，留意口型和气流。'
              : (graded === words.length
                  ? graded + ' 个词已评分'
                  : graded + ' / ' + words.length + ' 个词已评分') +
                (practice ? ' · 建议练 ' + practice + ' 个词' : ' · 点单词看发音要点')}
        </p>
      </div>
    </div>
  )
}

function Tip({ p, word, prior }: { p: Practice; word: SpokenWord; prior?: SpokenWord }) {
  const [chosen, setChosen] = useState(() => {
    if (word.phones[word.focus]?.quality === 'practice' || !prior) return word.focus
    const before = prior.phones[prior.focus]
    return before?.quality === 'practice' && word.phones[prior.focus]?.ipa === before.ipa
      ? prior.focus
      : word.focus
  })
  const phone = word.phones[chosen]
  if (!phone) return <p className="unscored-note">词典中暂时没有这个词的可靠读音，这次略过。</p>
  const [example, advice] = cues[phone.ipa] ?? []
  const pair = comparison(phone)
  return (
    <>
      <div className="phone-row" aria-label="点音标查看发音要点">
        {word.phones.map((item, i) => (
          <button
            key={i}
            type="button"
            className={'phone ' + item.quality}
            aria-label={
              '第 ' + (i + 1) + ' 个音 /' + item.ipa + '/' + (item.quality === 'practice' ? ' 建议练习' : '')
            }
            aria-pressed={chosen === i}
            onClick={() => {
              p.stopSound()
              setChosen(i)
            }}
          >
            {item.ipa}
          </button>
        ))}
      </div>
      {advice && (
        <div className="phone-tip">
          <div>
            <Lightbulb size={16} />
            <strong>
              {phone.quality === 'practice' ? '重点练习' : '发音要点'}{' '}
              <span className="ipa">/{phone.ipa}/</span>
            </strong>
            <button
              className="example"
              aria-label={p.sound === 'example' ? '停止播放' : '听例词 ' + example}
              onClick={() =>
                void p.play('example', example, { ...p.settings, speed: Math.min(0.85, p.settings.speed) })
              }
            >
              <span lang="en">{example}</span>
              {p.sound === 'example' ? <Square size={12} fill="currentColor" /> : <Volume2 size={15} />}
            </button>
          </div>
          <p>
            {phone.heard && (
              <>
                这次听起来更像 <b className="ipa">/{phone.heard}/</b>。{' '}
              </>
            )}
            {advice}
          </p>
          {pair && (
            <SoundButton
              p={p}
              id="sound-contrast"
              label={'听对比 · ' + pair.join(' / ')}
              slow
              clip={pair.join('. ') + '.'}
            />
          )}
        </div>
      )}
    </>
  )
}

export function WordDetail({
  p,
  word,
  clip,
  before,
  onDrill,
}: {
  p: Practice
  word: SpokenWord
  clip?: Int16Array<ArrayBuffer>
  before?: Drill
  onDrill?: (value: Drill) => void
}) {
  return (
    <section className="word-detail" aria-label="单词纠音">
      <div className="word-heading">
        <strong lang="en">{word.text}</strong>
        {onDrill && (
          <span className="word-score">
            {before?.word.score != null && word.score !== null && <span>上次 {before.word.score} → </span>}
            {word.score === null ? '未评分' : word.score + ' 分'}
          </span>
        )}
        {onDrill && word.phones.length > 0 && (
          <button className="text-btn drill-btn" onClick={() => onDrill({ word, clip })}>
            <Mic size={15} />
            单独练
            <ChevronRight size={13} />
          </button>
        )}
      </div>
      {word.score === null && word.phones.length > 0 && (
        <p className="unscored-note">没有足够的声音可供判断，下面是参考读音。</p>
      )}
      <Tip key={word.text} p={p} word={word} prior={before?.word} />
      {onDrill && (
        <div className="word-audio">
          {word.phones.length > 0 && (
            <SoundButton id="demo-word" p={p} clip={word.text} label="听单词示范" slow />
          )}
          {clip && <SoundButton id="mine-word" p={p} clip={clip} label="听我的发音" />}
          {before?.clip && <SoundButton id="last-word" p={p} clip={before.clip} label="听上次这个词" />}
        </div>
      )}
    </section>
  )
}

export function Details({
  p,
  take,
  previous,
  reference,
  wordOnly,
  onDrill,
}: {
  p: Practice
  take: Pair
  previous?: Pair
  reference: string
  wordOnly: boolean
  onDrill?: (value: Drill) => void
}) {
  const { result, pcm } = take
  const [at, setAt] = useState(() => attention(result.words, previous?.result.words))
  const word = result.words[at]
  const prior = previous?.result.words[at]
  if (!word)
    return (
      <div className="target">
        <span>参考内容</span>
        <p lang="en">{reference}</p>
      </div>
    )
  return (
    <>
      {!wordOnly && (
        <div className="word-picker" lang="en" aria-label="逐词发音">
          {result.words.map((item, i) => {
            const weak = item.phones.some((x) => x.quality === 'practice')
            return (
              <button
                type="button"
                key={i}
                onClick={() => {
                  p.stopSound()
                  setAt(i)
                }}
                aria-pressed={at === i}
                className={item.score === null ? 'unrated' : weak ? 'needs-work' : ''}
                aria-label={
                  item.text +
                  (item.score === null ? ' 未评分' : ' ' + item.score + ' 分') +
                  (weak ? ' 建议练习' : '')
                }
              >
                {item.text}
              </button>
            )
          })}
        </div>
      )}
      <WordDetail
        key={at}
        p={p}
        word={word}
        before={
          previous && prior?.text === word.text
            ? { word: prior, clip: wordClip(previous.pcm, prior) }
            : undefined
        }
        onDrill={wordOnly ? undefined : onDrill}
        clip={wordClip(pcm, word)}
      />
    </>
  )
}

export function GradeNote({ transcript }: { transcript: boolean }) {
  return (
    <details className="grade-note">
      <summary>
        <Info size={14} />
        评分说明
      </summary>
      <p>
        {transcript ? '对话以识别出的原话为参考。转写有误时，请以示范句跟读为准。' : ''}
        本机根据录音和英语音素的匹配程度估分，范围为
        0–100。整句还看有多少声音能对应上，分数与逐词平均值会有差异。音标以美式读音为参考。连读、不同口音与环境噪声都可能影响判断，不评语调或口音好坏。
      </p>
    </details>
  )
}
