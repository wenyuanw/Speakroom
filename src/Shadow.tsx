import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, LoaderCircle, Mic, RotateCcw, Square, Volume2, X } from 'lucide-react'
import { external, routeName } from './providers.ts'
import { listen } from './api.ts'
import { compareWords, type Recording } from './practice.ts'
import { Recorder, microphoneMessage } from './sound.ts'
import { PlayButton } from './Shared.tsx'
import type { Practice } from './usePractice.ts'

export type Target = { text: string; replace: boolean; review?: boolean }

export function Shadow({ p, target, close }: { p: Practice; target: Target; close: () => void }) {
  const [result, setResult] = useState<Recording>()
  const [phase, setPhase] = useState<'idle' | 'request' | 'record' | 'busy'>('idle')
  const [problem, setProblem] = useState('')
  const mic = useRef<Recorder | null>(null)
  const [meter, setMeter] = useState({ seconds: 0, volume: 0 })
  const task = useRef<AbortController | null>(null)
  const comparison = result && compareWords(target.text, result.text)
  const stop = useCallback(() => {
    mic.current?.close()
    mic.current = null
    task.current?.abort()
    task.current = null
    setPhase('idle')
  }, [])
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [stop])

  async function analyze(pcm: Int16Array<ArrayBuffer>) {
    const job = new AbortController()
    task.current = job
    setPhase('busy')
    try {
      const transcript = await listen(pcm, AbortSignal.any([job.signal, AbortSignal.timeout(45000)]))
      if (!job.signal.aborted) setResult({ pcm, ...transcript })
    } catch (error) {
      if (!job.signal.aborted) setProblem(error instanceof Error ? error.message : '没有听清，请再试一次。')
    } finally {
      if (task.current === job) {
        task.current = null
        setPhase('idle')
      }
    }
  }

  function start() {
    p.stopSound()
    setProblem('')
    setResult(undefined)
    setPhase('request')
    setMeter({ seconds: 0, volume: 0 })
    let last = -1
    const recorder = new Recorder({
      level(volume, seconds) {
        if (seconds - last > 0.07) {
          last = seconds
          setMeter({ volume, seconds })
        }
      },
      finish: (pcm) => {
        mic.current = null
        void analyze(pcm)
      },
      failure: (message) => {
        mic.current = null
        setPhase('idle')
        setProblem(message)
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

  return (
    <div className="shadow-practice">
      <div className="target">
        <span>示范句</span>
        <p lang="en">
          {comparison
            ? comparison.words.map(({ word, matched }, i) => (
                <span key={i}>
                  <span className={matched ? '' : 'different'}>{word}</span>{' '}
                </span>
              ))
            : target.text}
        </p>
        <button
          className="text-btn"
          disabled={phase !== 'idle'}
          onClick={() =>
            void p.play('shadow', target.text, { ...p.settings, speed: Math.min(0.85, p.settings.speed) })
          }
        >
          <Volume2 size={17} />
          {p.sound === 'shadow' ? '停止播放' : '慢速示范'}
        </button>
      </div>
      {result && (
        <div className="speech learner">
          <strong>我说的是</strong>
          <div>
            <span lang="en">{result.text}</span>
            <PlayButton p={p} text={result.pcm} id="mine-shadow" label="回听跟读录音" />
          </div>
          {comparison?.exact ? (
            <p className="match">
              <Check size={16} />
              识别出的用词和顺序与示范一致
            </p>
          ) : (
            <p>转写和示范有差别，请回听核对。标出的单词可能漏读，也可能是识别偏差。</p>
          )}
        </div>
      )}
      {phase === 'record' && (
        <div className="shadow-meter">
          <Mic size={16} />
          <span>正在听</span>
          <meter aria-label="麦克风音量" min={0} max={1} value={meter.volume} />
          <time>{Math.floor(meter.seconds)} / 45 秒</time>
        </div>
      )}
      <p className="muted panel-foot">
        {external(p.services, 'listen') && p.services
          ? '跟读录音由 ' + routeName(p.services.routes.listen) + ' 识别。'
          : ''}
        {target.review
          ? '在这里练习不会修改对话记录。关闭后清除本次跟读录音。'
          : target.replace
            ? '选「替换上一句」后，才会更新本轮对话。'
            : '你可以反复跟读，选「用这句回答」后才会发送给 Milo。'}
      </p>
      {(problem || p.problem?.message) && (
        <p role="alert" className="problem">
          {problem || p.problem?.message}
        </p>
      )}
      <div className="actions">
        {phase === 'idle' ? (
          <>
            <button className={'button ' + (!result ? 'orange full' : '')} onClick={start}>
              {result ? (
                <>
                  <RotateCcw size={17} />
                  再练一遍
                </>
              ) : (
                <>
                  <Mic size={17} />
                  开始跟读
                </>
              )}
            </button>
            {result && target.review && (
              <button className="button orange" onClick={close}>
                <Check size={17} />
                完成跟读
              </button>
            )}
            {result && !target.review && (
              <button
                className="button orange"
                onClick={() => {
                  close()
                  p.accept(result, target.replace)
                }}
              >
                <ArrowUp size={17} />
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
              <span className="text-btn">
                <LoaderCircle size={17} className="spin" />
                {phase === 'busy' ? '正在识别' : '等待授权'}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
