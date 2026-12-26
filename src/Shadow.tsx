import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  AudioLines,
  Check,
  ChevronRight,
  LoaderCircle,
  Mic,
  PencilLine,
  RotateCcw,
  Square,
  X,
} from 'lucide-react'
import { external, routeName } from './providers.ts'
import { assess, listen } from './api.ts'
import { compareWords, type Recording, type Turn } from './practice.ts'
import { Recorder, microphoneMessage } from './sound.ts'
import { Details, GradeNote, ScoreHero, SoundButton, WordDetail, type Drill } from './Pronunciation.tsx'
import { validPhrase, type Assessment, type ScoreSummary } from './pronunciation.ts'
import type { Practice } from './usePractice.ts'

export type Target = {
  text: string
  replace: boolean
  review?: boolean
  solo?: boolean
  turnId?: string
  saved?: ScoreSummary
}
type Phase = 'idle' | 'request' | 'record' | 'busy'
type PCM = Int16Array<ArrayBuffer>
type Take = {
  pcm: PCM
  result?: Assessment
  transcript?: Recording
  problem?: string
  asrProblem?: string
  original?: boolean
}
type Props = { p: Practice; target: Target; close: () => void }

export function ScoreLink({
  turn,
  open,
  disabled = false,
  history = false,
}: {
  turn: Turn
  open: (target: Target) => void
  disabled?: boolean
  history?: boolean
}) {
  const recap = turn.pronunciation
  return (
    <button
      type="button"
      className="text-btn score-link"
      disabled={disabled}
      title={history ? '按原话练发音' : '查看这句的发音和纠音建议'}
      aria-label={'发音评分' + (recap ? ' ' + recap.score + ' 分' : '')}
      onClick={() => open({ text: turn.human, review: true, replace: false, turnId: turn.id, saved: recap })}
    >
      <AudioLines size={16} />
      {recap ? '发音 ' + recap.score + ' 分' : history ? '练发音' : '发音评分'}
      <ChevronRight size={14} />
    </button>
  )
}

const message = (e: unknown) =>
  e instanceof Error && e.name !== 'TimeoutError' ? e.message : '等待超时，请再试一次。'

function Transcript({ target, recording }: { target: Target; recording: Recording }) {
  const comparison = compareWords(target.text, recording.text)
  return (
    <div className="speech learner take-text">
      <div>
        <span className="transcribed">我说的是</span> <span lang="en">{recording.text}</span>
      </div>
      {comparison.exact ? (
        <p className="match">
          <Check size={15} />
          识别出的用词和顺序与示范一致
        </p>
      ) : (
        <>
          <p>
            对照示范{' '}
            <span lang="en">
              {comparison.words.map(({ word, matched }, i) => (
                <span key={i}>
                  <span className={matched ? '' : 'different'}>{word}</span>{' '}
                </span>
              ))}
            </span>
          </p>
          <p>转写和示范有差别，可能漏读或识别有误。发音评分单独分析录音。</p>
        </>
      )}
    </div>
  )
}

function TakeView({
  p,
  target,
  close,
  drill,
  beginDrill,
}: Props & {
  drill?: Drill
  beginDrill?: (next: Drill) => void
}) {
  const sample = target.turnId ? p.recordings.get(target.turnId) : undefined
  const [take, setTake] = useState<Take | undefined>(() =>
    sample ? { pcm: sample, original: true } : undefined,
  )
  const [reference, setReference] = useState(target.text)
  const [draft, setDraft] = useState<string>()
  const edited = reference !== target.text
  const [last, setLast] = useState<Take>()
  const [phase, setPhase] = useState<Phase>(sample ? 'busy' : 'idle')
  const [problem, setProblem] = useState('')
  const [meter, setMeter] = useState({ seconds: 0, volume: 0 })
  const mic = useRef<Recorder | null>(null)
  const task = useRef<AbortController | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const busy = phase !== 'idle'
  const source = !!target.turnId
  const transcribe = !drill && !source && !target.solo
  const score = take?.result
  const previous =
    last?.result?.score ?? (take?.original || edited ? undefined : (drill?.word.score ?? target.saved?.score))
  const transcript = take?.transcript
  const stop = useCallback(() => {
    mic.current?.close()
    mic.current = null
    task.current?.abort()
    task.current = null
    setPhase('idle')
  }, [])

  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', hide)
    }
  }, [stop])
  const scoreTurn = p.scoreTurn
  // Retrying or fixing a transcript must never send audio to speech recognition
  // a second time. Edited references stay out of the original turn cache.
  const rescore = useCallback(
    async (value: Take, text: string) => {
      const job = new AbortController()
      task.current?.abort()
      task.current = job
      setProblem('')
      setPhase('busy')
      try {
        const result =
          value.original && target.turnId && text === target.text
            ? await scoreTurn(target.turnId, value.pcm, text)
            : await assess(value.pcm, text, AbortSignal.any([job.signal, AbortSignal.timeout(30000)]))
        if (!job.signal.aborted) setTake({ ...value, result, problem: undefined })
      } catch (e) {
        if (!job.signal.aborted) setTake({ ...value, problem: message(e) })
      } finally {
        if (task.current === job) {
          task.current = null
          setPhase('idle')
        }
      }
    },
    [scoreTurn, target.text, target.turnId],
  )
  useEffect(() => {
    if (sample) void rescore({ pcm: sample, original: true }, target.text)
  }, [sample, target.text, rescore])
  useEffect(() => {
    const panel = box.current?.closest('.panel-body')
    if (panel) panel.scrollTop = 0
  }, [phase, take])

  async function analyze(pcm: PCM) {
    const job = new AbortController()
    task.current = job
    setPhase('busy')
    const [grade, asr] = await Promise.allSettled([
      assess(pcm, reference, AbortSignal.any([job.signal, AbortSignal.timeout(30000)])),
      transcribe
        ? listen(pcm, AbortSignal.any([job.signal, AbortSignal.timeout(45000)]))
        : Promise.resolve(undefined),
    ])
    if (job.signal.aborted || task.current !== job) return
    const next: Take = { pcm }
    if (grade.status === 'fulfilled') next.result = grade.value
    else next.problem = message(grade.reason)
    if (asr.status === 'fulfilled') {
      if (asr.value) next.transcript = { pcm, ...asr.value }
    } else next.asrProblem = '转写未完成。' + message(asr.reason)
    if (take?.result?.score != null) setLast(take)
    setTake(next)
    task.current = null
    setPhase('idle')
  }

  function start() {
    p.stopSound()
    p.setProblem(undefined)
    setProblem('')
    setPhase('request')
    setMeter({ seconds: 0, volume: 0 })
    let lastMeter = -1
    const recorder = new Recorder({
      level(volume, seconds) {
        if (seconds - lastMeter > 0.07) {
          lastMeter = seconds
          setMeter({ volume, seconds })
        }
      },
      finish(pcm) {
        if (mic.current !== recorder) return
        mic.current = null
        void analyze(pcm)
      },
      failure(error) {
        if (mic.current !== recorder) return
        mic.current = null
        setProblem(error)
        setPhase('idle')
      },
    })
    mic.current = recorder
    void recorder
      .start(p.settings.silence)
      .then(() => {
        if (mic.current === recorder) setPhase('record')
      })
      .catch((error) => recorder.fail(microphoneMessage(error)))
  }

  const showResult = take && !busy
  const playFull = reference.length <= 320 && (
    <SoundButton p={p} id="shadow" label={drill ? '听单词示范' : '慢速示范'} slow clip={reference} />
  )
  const back = () => {
    p.stopSound()
    p.setProblem(undefined)
    close()
  }
  const error = problem || p.problem?.message || (!busy && (take?.problem || take?.asrProblem))
  if (draft !== undefined) {
    const text = draft.trim().replace(/\s+/g, ' ')
    const valid = validPhrase(text)
    return (
      <form
        className="reference-editor"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          setDraft(undefined)
          setReference(text)
          setProblem('')
          if (take) {
            const original = { pcm: take.pcm, original: true }
            setTake(original)
            void rescore(original, text)
          }
        }}
      >
        <label htmlFor="reference">我想说的是</label>
        <textarea
          autoFocus
          lang="en"
          id="reference"
          value={draft}
          rows={3}
          maxLength={1200}
          onChange={(e) => setDraft(e.target.value)}
        />
        {text && !valid && (
          <p className="problem" role="alert">
            请输入英文，数字请用英文拼写。
          </p>
        )}
        <p className="muted">
          {take ? '用这段原录音在本机重新评分。' : '用修改后的句子重新跟读。'}
          仅本次练习有效，对话和已保存的分数保持不变。
        </p>
        <div className="actions">
          <button type="button" className="button" onClick={() => setDraft(undefined)}>
            取消
          </button>
          <button type="submit" className="button orange" disabled={!valid || text === reference}>
            {take ? '重新评分' : '使用这句'}
          </button>
        </div>
      </form>
    )
  }
  return (
    <div className="shadow-practice" ref={box}>
      {(drill || target.solo) && (
        <div className="drill-top">
          <button className="text-btn" onClick={back}>
            <ArrowLeft size={15} />
            {drill ? '返回整句' : '换个内容'}
          </button>
          <span>{drill ? '单词练习' : '本机评分'}</span>
        </div>
      )}
      {showResult && score ? (
        <>
          <ScoreHero
            result={score}
            previous={previous}
            baseline={drill && !last ? '句中' : '上次'}
            wordOnly={!!drill || score.words.length === 1}
          />
          <Details
            p={p}
            take={{ pcm: take.pcm, result: score }}
            previous={last?.result ? { pcm: last.pcm, result: last.result } : undefined}
            reference={reference}
            wordOnly={!!drill || score.words.length === 1}
            onDrill={beginDrill}
          />
        </>
      ) : drill && !busy ? (
        <WordDetail p={p} word={drill.word} />
      ) : (
        <div className="target">
          <span>
            {edited ? '修改后的参考句' : source ? '对话原句 · 来自语音转写' : drill ? '练习单词' : '示范句'}
          </span>
          <p lang="en">{reference}</p>
          {!busy && !take && playFull}
        </div>
      )}
      {!busy && (drill || take) && (
        <div className="take-audio">
          {playFull}
          {take && (
            <SoundButton
              p={p}
              id="mine-shadow"
              clip={take.pcm}
              label={source && take.original ? '听原录音' : '回听跟读录音'}
            />
          )}
          {!last && drill?.clip && <SoundButton p={p} id="in-line" clip={drill.clip} label="听句中发音" />}
          {last && <SoundButton p={p} id="previous" clip={last.pcm} label="听上次" />}
        </div>
      )}
      {showResult && transcript && <Transcript recording={transcript} target={target} />}
      {phase === 'record' && (
        <div className="shadow-meter" role="status">
          <Mic size={16} />
          <span>正在听</span>
          <meter aria-label="麦克风音量" min={0} max={1} value={meter.volume} />
          <time>{Math.floor(meter.seconds)} / 45 秒</time>
        </div>
      )}
      {!busy && (
        <div className="practice-note">
          {!take ? (
            <p>
              {drill ? (
                '只练这个词，不会替换整句录音。'
              ) : target.solo ? (
                '听示范后照着读。录音只在本机评分，练完即可查看发音要点。'
              ) : source ? (
                <>
                  {' '}
                  {!edited && target.saved && (
                    <>
                      上次发音 {target.saved.score} 分。
                      {target.saved.practice && (
                        <>
                          建议练 <b lang="en">{target.saved.practice}</b>。
                        </>
                      )}
                    </>
                  )}
                  原录音已清除，可按{edited ? '修改后的句子' : '当时的转写'}重新练习。
                </>
              ) : (
                <>
                  跟读后会在本机评分，点单词可听发音和查看口型建议。
                  {target.review
                    ? '本次练习不会修改历史记录。'
                    : target.replace
                      ? '选「替换上一句」后才会更新对话。'
                      : '选「用这句回答」后才会发给 Milo。'}
                </>
              )}
              {transcribe && external(p.services, 'listen') && p.services
                ? '跟读录音由 ' + routeName(p.services.routes.listen) + ' 识别。'
                : ''}
            </p>
          ) : (
            source && (
              <p>
                {edited
                  ? '已按修改后的参考句评分。原对话和已保存的分数保持不变。'
                  : '参考句来自语音转写。识别有误时，可按你实际想说的内容重新评分。'}
              </p>
            )
          )}
          {source && (!take || take.original) && (
            <button
              className="text-btn edit-reference"
              onClick={() => {
                p.stopSound()
                p.setProblem(undefined)
                setDraft(reference)
              }}
            >
              <PencilLine size={14} />
              修改参考句
            </button>
          )}
          {take && !score && (
            <button
              className="text-btn edit-reference"
              onClick={() => {
                p.stopSound()
                p.setProblem(undefined)
                void rescore(take, reference)
              }}
            >
              <RotateCcw size={14} />
              重试评分
            </button>
          )}
          {reference.length > 320 && <p>较长的句子可点单词听示范。</p>}
          {take && score && <GradeNote transcript={source && !edited} />}
        </div>
      )}
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
      <div className="actions take-controls">
        {!busy ? (
          <>
            <button
              className={'button ' + (!take ? 'orange full' : !transcript && !target.review ? 'orange' : '')}
              onClick={start}
            >
              {take ? (
                <>
                  <RotateCcw size={16} />
                  再练一遍
                </>
              ) : (
                <>
                  <Mic size={17} />
                  {drill ? '开始练词' : '开始跟读'}
                </>
              )}
            </button>
            {take && target.review && (
              <button className="button orange" onClick={back}>
                <Check size={16} />
                {drill ? '练完了' : source ? '完成' : '完成跟读'}
              </button>
            )}
            {take && !target.review && transcript && (
              <button
                className="button orange"
                onClick={() => {
                  close()
                  p.accept(transcript, target.replace)
                }}
              >
                <ArrowUp size={16} />
                {target.replace ? '替换上一句' : '用这句回答'}
              </button>
            )}
          </>
        ) : (
          <>
            <button className="text-btn" onClick={stop}>
              <X size={15} />
              取消
            </button>
            {phase === 'record' ? (
              <button className="button orange" onClick={() => mic.current?.finish()}>
                <Square fill="currentColor" size={15} />
                说完了
              </button>
            ) : (
              <span className="text-btn" role="status">
                <LoaderCircle size={17} className="spin" />
                {phase === 'busy' ? '正在分析发音' : '等待授权'}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export function Shadow(props: Props) {
  const { p } = props
  const [drill, setDrill] = useState<Drill>()
  function beginDrill(next: Drill) {
    p.stopSound()
    p.setProblem(undefined)
    setDrill(next)
    if (p.services && !external(p.services, 'speak'))
      void p.play('shadow', next.word.text, { ...p.settings, speed: Math.min(p.settings.speed, 0.85) })
  }
  return (
    <>
      <div hidden={!!drill}>
        <TakeView {...props} beginDrill={beginDrill} />
      </div>
      {drill && (
        <TakeView
          p={p}
          target={{ text: drill.word.text, replace: false, review: true }}
          drill={drill}
          close={() => setDrill(undefined)}
        />
      )}
    </>
  )
}
