import { useState } from 'react'
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Headphones,
  Mic,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react'
import { external, routeName } from './providers.ts'
import { contrasts, validPhrase } from './pronunciation.ts'
import { Shadow } from './Shadow.tsx'
import type { Practice } from './usePractice.ts'

export function PronunciationStudio({ p }: { p: Practice }) {
  const [index, setIndex] = useState(0)
  const [draft, setDraft] = useState('')
  const [line, setLine] = useState('')
  const [first, a, second, b, sentence] = contrasts[index]
  const suggested = [
    ...new Set(
      [p.current, ...p.history]
        .flatMap((session) =>
          session.turns
            .slice()
            .reverse()
            .map((turn) => turn.pronunciation?.practice?.toLowerCase()),
        )
        .filter((s): s is string => !!s),
    ),
  ].slice(0, 5)
  const text = draft.trim().replace(/\s+/g, ' ')
  const valid = validPhrase(text)
  const remote = external(p.services, 'speak') && p.services
  function exercise(value: string) {
    p.stopSound()
    p.setProblem(undefined)
    setLine(value)
    if (p.services && !remote)
      void p.play('shadow', value, { ...p.settings, speed: Math.min(0.85, p.settings.speed) })
  }
  if (line)
    return (
      <Shadow
        p={p}
        target={{ text: line, replace: false, review: true, solo: true }}
        close={() => {
          p.stopSound()
          p.setProblem(undefined)
          setLine('')
        }}
      />
    )
  return (
    <div className="studio">
      <div className="studio-label">
        <label className="contrast-select">
          易混音练习 <ChevronDown size={16} />
          <select
            aria-label="选择易混音"
            value={index}
            onChange={(e) => {
              p.stopSound()
              p.setProblem(undefined)
              setIndex(Number(e.target.value))
            }}
          >
            {contrasts.map(([one, left, two, right], at) => (
              <option key={one} value={at}>
                {one} /{left}/ · {two} /{right}/
              </option>
            ))}
          </select>
        </label>
        <button
          className="text-btn"
          onClick={() => {
            p.stopSound()
            p.setProblem(undefined)
            setIndex((index + 1) % contrasts.length)
          }}
        >
          <RefreshCw size={14} />
          换一组
        </button>
      </div>
      <div className="contrast">
        <div className="contrast-pair">
          {(
            [
              [first, a],
              [second, b],
            ] as const
          ).map(([word, sound]) => (
            <button key={word} aria-label={'练习 ' + word} onClick={() => exercise(word)}>
              <span lang="en">{word}</span>
              <span className="ipa">/{sound}/</span>
              <Mic size={16} />
            </button>
          ))}
        </div>
        <button
          className="pair-audio"
          onClick={() => void p.play('contrast', first + '. ' + second + '.', { ...p.settings, speed: 0.83 })}
        >
          {p.sound === 'contrast' ? (
            <>
              <Square size={13} fill="currentColor" />
              停止播放
            </>
          ) : (
            <>
              <Headphones size={16} />
              听一听区别
            </>
          )}
        </button>
      </div>
      <button className="practice-example" onClick={() => exercise(sentence)}>
        <span>练整句</span>
        <b lang="en">{sentence}</b>
        <ChevronRight size={17} />
      </button>
      {suggested.length > 0 && (
        <div className="recent-sounds">
          <h3>对话中值得再练的词</h3>
          <div>
            {suggested.map((word) => (
              <button key={word} onClick={() => exercise(word)} lang="en">
                {word}
              </button>
            ))}
          </div>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) exercise(text)
        }}
      >
        <div className="studio-label">
          <label htmlFor="self-phrase">自己选词或短句</label>
          {p.cue.hint && p.cue.hint.length <= 200 && (
            <button type="button" className="text-btn" onClick={() => setDraft(p.cue.hint)}>
              用本轮提示
            </button>
          )}
        </div>
        <textarea
          id="self-phrase"
          lang="en"
          value={draft}
          maxLength={200}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="在这里输入想练习的英文…"
          rows={2}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (valid) exercise(text)
            }
          }}
        />
        {text && !valid && (
          <p role="alert" className="problem">
            请输入英文单词或短句，数字请用英文拼写。
          </p>
        )}
        {p.problem && (
          <p role="alert" className="problem">
            {p.problem.message}
          </p>
        )}
        <div className="studio-bottom">
          <div>
            <ShieldCheck size={15} />
            <span>
              录音只在本机评分，不加入对话。
              {remote ? '试听文字会发给 ' + routeName(remote.routes.speak) + '。' : ''}
            </span>
          </div>
          <button type="submit" className="button orange" disabled={!valid}>
            去练习
            <ArrowRight size={17} />
          </button>
        </div>
      </form>
    </div>
  )
}
