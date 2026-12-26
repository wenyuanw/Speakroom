import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  AudioLines,
  Check,
  ChevronDown,
  CircleHelp,
  Cloud,
  Clock3,
  EyeOff,
  Flame,
  Gauge,
  History,
  Languages,
  Lightbulb,
  LoaderCircle,
  MessageCircleMore,
  Mic,
  PhoneOff,
  RefreshCcw,
  RotateCcw,
  Settings2,
  Sparkles,
  Speech,
  Square,
  Volume2,
  X,
} from 'lucide-react'
import scenes from '../scenes.json'
import {
  isFarewell,
  completedGoals,
  levels,
  speedLabel,
  speeds,
  todaySeconds,
  type Level,
  type Session,
} from './practice.ts'
import { usePractice, type Practice } from './usePractice.ts'
import { ScenePicker } from './Scenes.tsx'
import { anyExternal, external, privacy, routeName, kindNames } from './providers.ts'
import { Dialog, HistoryView, SessionView, Configuration } from './Panels.tsx'
import { Shadow, type Target, ScoreLink } from './Shadow.tsx'
import { PlayButton, SceneArt } from './Shared.tsx'

import { PronunciationStudio } from './PronunciationStudio.tsx'

const titles = {
  studio: '发音训练',
  settings: '练习设置',
  services: '练习设置',
  scenes: '选择场景',
  history: '练习记录',
  script: '本轮对话',
  end: '结束本次练习？',
  saved: '本次练习回顾',
  shadow: '跟读练习',
}
type Panel = keyof typeof titles | null

function Header({ p, open }: { p: Practice; open: (panel: Panel) => void }) {
  const [today, setToday] = useState(() => new Date())
  useEffect(() => {
    const update = () => {
      const now = new Date()
      setToday((prev) => (prev.toDateString() === now.toDateString() ? prev : now))
    }
    const id = window.setInterval(update, 60_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const seconds = todaySeconds([p.current, ...p.history], today)
  const minutes = Math.floor(seconds / 60)
  return (
    <header className="header">
      <div className="container header-inner">
        <div className="wordmark">
          <img width="39" height="39" src="/logo.svg" alt="" />
          Speakroom
        </div>
        <nav aria-label="主导航">
          <button
            className="nav-item selected"
            aria-current="page"
            onClick={() => {
              window.scrollTo({ top: 0 })
              document.querySelector<HTMLButtonElement>('.primary')?.focus({ preventScroll: true })
            }}
          >
            <AudioLines />
            口语练习
          </button>
          <button
            className="nav-item"
            disabled={p.busy}
            aria-label="发音训练"
            title="发音训练"
            onClick={() => {
              p.setProblem(undefined)
              open('studio')
            }}
          >
            <Speech />
            <span>
              发音<span>训练</span>
            </span>
          </button>
          <button
            className="nav-item"
            disabled={p.busy}
            aria-label="练习记录"
            title="练习记录"
            onClick={() => open('history')}
          >
            <History />
            <span>
              <span>练习</span>记录
            </span>
          </button>
        </nav>
        <div className="head-actions">
          <button
            disabled={p.busy}
            className="goal-indicator"
            onClick={() => open('history')}
            title={'今天已开口 ' + Math.round(seconds) + ' 秒，查看记录'}
          >
            <Flame className="flame" size={21} fill="currentColor" />
            <span className="today-text">今日开口</span>
            <strong>{!minutes && seconds > 0 ? Math.max(1, Math.round(seconds)) + ' 秒' : minutes}</strong>
            <span className="goal-max">/ {p.settings.goal} 分钟</span>
          </button>
          <span className="divider" />
          <button
            className="icon-btn config"
            disabled={p.busy}
            aria-label="练习设置"
            title={p.services ? privacy(p.services.routes) : '练习设置'}
            onClick={() => open('settings')}
          >
            <Settings2 size={22} />
            {anyExternal(p.services) && <Cloud className="cloud-mark" size={15} />}
          </button>
        </div>
      </div>
    </header>
  )
}

function useDropdown(disabled: boolean) {
  const [show, setShow] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!show) return
    if (disabled) {
      setShow(false)
      return
    }
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setShow(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setShow(false)
        ref.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [show, disabled])
  return { show, setShow, ref }
}

function SpeedMenu({ p }: { p: Practice }) {
  const { show, setShow, ref } = useDropdown(p.busy)
  return (
    <div className="speed" ref={ref}>
      <button
        className="tool-btn"
        onClick={() => setShow(!show)}
        disabled={p.busy}
        aria-expanded={show}
        aria-label={'语速 ' + speedLabel(p.settings.speed)}
      >
        <Gauge size={17} />
        {speedLabel(p.settings.speed)}
        <ChevronDown size={14} />
      </button>
      {show && (
        <div className="speed-list">
          {speeds.map((speed) => (
            <button
              key={speed}
              aria-pressed={speed === p.settings.speed}
              onClick={() => {
                p.change({ speed })
                setShow(false)
                if (p.sound === 'milo') {
                  p.stopSound()
                  void p.play('milo', p.cue.en, { ...p.settings, speed })
                }
              }}
            >
              {speedLabel(speed)} {speed === p.settings.speed && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Mascot({ p }: { p: Practice }) {
  const speaking = p.audible && !p.sound.startsWith('mine')
  const listening = p.phase === 'record'
  const viz = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!speaking || !viz.current) return
    const node = viz.current
    let frame = 0
    const update = () => {
      node.style.setProperty('--strength', String(0.32 + p.player.level()))
      frame = requestAnimationFrame(update)
    }
    update()
    return () => {
      cancelAnimationFrame(frame)
      node.style.removeProperty('--strength')
    }
  }, [p.player, speaking])
  const state = listening ? 'listening' : speaking ? 'speaking' : p.busy ? 'thinking' : 'rest'
  return (
    <div ref={viz} className={'mascot ' + state} aria-hidden="true">
      <div className="air" />
      <div className="milo-shadow" />
      <img className="milo" src="/art/milo.png" alt="" draggable="false" />
      {[0, 1].map((side) => (
        <div key={side} className={'wave wave-' + side}>
          {[17, 40, 70, 43, 28, 49, 20, 9].map((h, i) => (
            <i
              key={i}
              style={{
                height: (listening ? Math.max(6, h * (0.3 + 1.7 * p.meter.volume)) : h) + '%',
                animationDelay: -0.14 * i + 's',
              }}
            />
          ))}
        </div>
      ))}
      <svg className="star star-one" viewBox="0 0 24 26">
        <path d="M12 0C13.9 9.1 15.8 11.3 24 13 15.8 14.7 13.9 16.9 12 26 10.1 16.9 8.2 14.7 0 13 8.2 11.3 10.1 9.1 12 0Z" />
      </svg>
      <svg className="star star-two" viewBox="0 0 24 26">
        <path d="M12 0C13.9 9.1 15.8 11.3 24 13 15.8 14.7 13.9 16.9 12 26 10.1 16.9 8.2 14.7 0 13 8.2 11.3 10.1 9.1 12 0Z" />
      </svg>
    </div>
  )
}

function Controls({ p, end }: { p: Practice; end: () => void }) {
  const { phase, busy, sound, capturing } = p
  const recording = phase === 'record'
  const label = {
    idle: p.redo ? '重新说' : sound === 'milo' ? '打断并说' : '点击说话',
    request: '等待授权',
    record: '说完了',
    listen: '正在识别',
    think: '思考中',
  }[phase]
  const blocked = !busy && (p.health?.teacher === 'error' || p.needsCredentials)
  return (
    <div className="controls">
      <button className="control secondary" disabled={busy} onClick={() => void p.play('milo', p.cue.en)}>
        <span>{sound === 'milo' ? <Square fill="currentColor" size={18} /> : <Volume2 size={24} />}</span>
        {sound === 'milo' ? '停止播放' : '听一遍'}
      </button>
      <button
        className={'control primary ' + phase}
        disabled={blocked || (busy && !recording)}
        aria-label={label}
        aria-keyshortcuts="Space"
        title={busy && !recording ? label : '按空格键也可以操作'}
        onClick={p.toggleMic}
      >
        <span>
          {recording ? (
            <Square fill="currentColor" size={27} />
          ) : busy ? (
            <LoaderCircle className="spin" size={34} />
          ) : (
            <Mic size={35} strokeWidth={2.15} />
          )}
        </span>
        {label}
      </button>
      <button className="control secondary finish" onClick={busy ? p.cancel : end}>
        <span>{busy ? <X size={24} /> : <PhoneOff size={22} />}</span>
        {capturing ? '取消录音' : busy ? '取消' : '结束练习'}
      </button>
    </div>
  )
}

function Caption({ p }: { p: Practice }) {
  const line = p.cue.en
  const chinese = p.cue.zh
  const first = line === scenes[0].opening.en
  return (
    <div className="caption" aria-live="polite">
      <h1 key={line} lang="en" className={line.length > 80 ? 'long' : ''}>
        {first ? (
          <>
            Hi there!
            <br />
            What can I get for you today?
          </>
        ) : (
          line
        )}
      </h1>
      {chinese && (
        <button
          className={'translation ' + (!p.settings.translation ? 'hidden-zh' : '')}
          onClick={() => p.change({ translation: !p.settings.translation })}
          aria-label={p.settings.translation ? '隐藏中文' : '显示中文'}
        >
          {p.settings.translation ? (
            <>
              {chinese}
              <EyeOff size={15} />
            </>
          ) : (
            <>
              <Languages size={16} /> 显示中文
            </>
          )}
        </button>
      )}
      {!chinese && (
        <span className="subtitle-wait">
          {p.refining && p.settings.translation ? (
            <span className="loading-dots">
              <i />
              <i />
              <i />
            </span>
          ) : null}
        </span>
      )}
    </div>
  )
}

function Stage({ p, open }: { p: Practice; open: (panel: Panel) => void }) {
  const loading = p.health?.teacher === 'loading' || p.health?.voice === 'loading'
  const offline = p.health?.teacher === 'error' || p.health?.voice === 'error'
  const recording = p.phase === 'record'
  const missing = p.services?.missing[0]
  const remoteMic = p.services && external(p.services, 'listen') ? routeName(p.services.routes.listen) : ''
  const ended = !p.redo && isFarewell(p.current.turns.at(-1)?.human ?? '')
  const live = recording
    ? '正在听'
    : p.sound === 'milo' && p.audible
      ? '正在说'
      : p.phase === 'listen'
        ? '识别中'
        : ''
  return (
    <section className="stage card" aria-label="口语练习室">
      <div className="stage-top">
        <div className="partner">
          <span className={'dot ' + (offline ? 'offline' : loading ? 'loading' : '')} />
          <b>Milo</b>
          <span className="partner-role">{live || p.scene.role}</span>
          <button
            className="mobile-scene"
            aria-label="更换练习场景"
            disabled={p.busy}
            onClick={() => open('scenes')}
          >
            {p.scene.title}
            <ChevronDown size={13} />
          </button>
        </div>
        <div className="stage-tools">
          <button
            role="switch"
            aria-label="连续对话"
            aria-checked={p.settings.continuous}
            title="第一次手动开麦后，Milo 说完就会自动听你回答"
            className="auto-toggle"
            onClick={() => p.change({ continuous: !p.settings.continuous })}
          >
            <span>连续对话</span>
            <i />
          </button>
          <SpeedMenu p={p} />
          <button
            className="tool-btn script-btn"
            aria-label="本轮对话"
            disabled={p.busy}
            onClick={() => open('script')}
          >
            <MessageCircleMore size={17} />
            <span>本轮对话</span>
          </button>
        </div>
      </div>
      <Mascot p={p} />
      <Caption p={p} />
      <div className="stage-notice" aria-live="polite">
        {p.problem || offline || p.storageError ? (
          <div className="problem" role="alert">
            <span>
              {p.problem?.message ??
                (offline ? '本地模型未就绪，请重新运行启动脚本。' : '本机存储已满，练习记录可能无法保存。')}
            </span>
            {p.problem?.outdated && (
              <button
                onClick={() =>
                  void p.reloadServices().catch((e) => p.setProblem({ message: e.message, outdated: true }))
                }
              >
                更新设置
              </button>
            )}
            {p.problem?.retry && <button onClick={p.retry}>重试</button>}
            {p.problem && (
              <button aria-label="关闭提示" onClick={() => p.setProblem(undefined)}>
                <X size={15} />
              </button>
            )}
          </div>
        ) : recording ? (
          <div className="record-notice">
            <Clock3 size={15} />
            {Math.floor(p.meter.seconds)} / 45 秒
            <span>
              {remoteMic ? '发送到 ' + remoteMic : p.settings.silence ? '停顿后自动发送' : '点击麦克风发送'}
            </span>
          </div>
        ) : p.phase === 'request' ? (
          <small>请允许使用麦克风</small>
        ) : p.draft ? (
          <p className="heard" lang="en">
            “{p.draft}”
          </p>
        ) : missing && !p.busy ? (
          <button className="cloud-notice missing-key" onClick={() => open('services')}>
            <Cloud size={14} />
            {kindNames[missing]}需要密钥 · 去设置
          </button>
        ) : p.redo && !p.busy ? (
          <div className="redo-tip">
            重说后会替换上一句 <button onClick={p.repeat}>取消重说</button>
          </div>
        ) : loading ? (
          <small>正在加载本地模型…</small>
        ) : ended && !p.busy ? (
          <div className="redo-tip">
            本轮已道别 <button onClick={() => open('script')}>回顾对话</button>
          </div>
        ) : p.settings.continuous ? (
          <div className="continuous">
            {remoteMic ? <Cloud size={15} /> : <AudioLines size={16} />}
            {remoteMic
              ? (p.autoResponding ? '即将开麦 · 录音发送到 ' : '连续对话 · 录音发送到 ') + remoteMic
              : p.autoResponding
                ? 'Milo 说完后会自动开麦'
                : '手动开麦后，自动轮流对话'}
          </div>
        ) : anyExternal(p.services) && p.services ? (
          <button
            className="cloud-notice"
            title={privacy(p.services.routes)}
            onClick={() => open('services')}
          >
            <Cloud size={14} />
            {remoteMic ? '录音由 ' + remoteMic + ' 识别' : '使用外部 AI 服务'}
          </button>
        ) : null}
      </div>
      <Controls p={p} end={() => open('end')} />
    </section>
  )
}

function SceneCard({ p, open }: { p: Practice; open: (panel: Panel) => void }) {
  const goals = completedGoals(p.current.turns)
  const editable = p.current.turns.length > 0 && !p.busy && !p.redo
  const { show: menu, setShow: setMenu, ref } = useDropdown(p.busy)

  return (
    <section className="card scene-card" aria-label="练习场景">
      <SceneArt scene={p.scene.art ?? p.scene.id}>
        <button className="swap" disabled={p.busy} onClick={() => open('scenes')}>
          <ArrowLeftRight size={15} />
          切换场景
        </button>
      </SceneArt>
      <div className="scene-body">
        <div className="scene-heading">
          <div className="scene-title">
            <h2>{p.scene.title}</h2>
            {p.scene.learner && <small>你的角色 · {p.scene.learner}</small>}
          </div>
          <div className="level-picker" ref={ref}>
            <button
              className="level-tag"
              aria-expanded={menu}
              aria-label={'难度 ' + levels[p.settings.level]}
              disabled={p.busy}
              onClick={() => setMenu(!menu)}
            >
              <span className={'bars ' + p.settings.level} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>{' '}
              {levels[p.settings.level]} <ChevronDown size={13} />
            </button>
            {menu && (
              <div className="speed-list">
                {(Object.keys(levels) as Level[]).map((key) => (
                  <button
                    key={key}
                    aria-pressed={key === p.settings.level}
                    onClick={() => {
                      p.change({ level: key })
                      setMenu(false)
                    }}
                  >
                    {levels[key]} {key === p.settings.level && <Check size={15} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className={'checklist-title ' + (goals.size === 3 ? 'complete' : '')}>
          <span>练习目标{editable && goals.size < 3 && <small>点击可调整</small>}</span>
          <span aria-live="polite">
            {goals.size === 3 && (
              <>
                <Check size={15} />
                全部完成{' '}
              </>
            )}
            {goals.size} / {p.scene.goals.length}
          </span>
        </div>
        <ul className="goals">
          {p.scene.goals.map(({ title }, i) => (
            <li key={i} className={goals.has(i + 1) ? 'done' : ''}>
              <button
                role="checkbox"
                aria-checked={goals.has(i + 1)}
                disabled={!editable}
                onClick={() => p.markGoal(i + 1)}
                title={editable ? (goals.has(i + 1) ? '标记为未完成' : '标记为已完成') : undefined}
              >
                <span className="check" aria-hidden="true">
                  {goals.has(i + 1) && <Check size={12} strokeWidth={3.5} />}
                </span>
                {title}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Support({ p, shadow }: { p: Practice; shadow: (target: Target) => void }) {
  const turn = p.current.turns.at(-1)
  const [showHint, setShowHint] = useState(!turn)
  const [hidden, setHidden] = useState(false)
  const suggest = !turn || showHint || p.redo
  const [alternate, setAlternate] = useState(false)
  const first = !turn || (p.redo && p.current.turns.length === 1)
  const cue = first && alternate ? p.scene.alternate : p.cue
  return (
    <section className={'card support ' + (suggest ? 'suggest' : 'feedback')} aria-label="口语辅助">
      <div className="support-title">
        <h2>
          {suggest ? <Lightbulb size={21} /> : <Sparkles size={20} />} {suggest ? '开口提示' : '表达建议'}
        </h2>
        {turn && !p.redo ? (
          <button
            className="text-btn"
            onClick={() => {
              setShowHint(!showHint)
              setHidden(false)
            }}
          >
            <RefreshCcw size={14} />
            {suggest ? '表达建议' : '开口提示'}
          </button>
        ) : (
          <button className="text-btn" onClick={() => setHidden(!hidden)}>
            {hidden ? (
              '显示提示'
            ) : (
              <>
                <EyeOff size={15} /> 隐藏
              </>
            )}
          </button>
        )}
      </div>
      {suggest ? (
        hidden ? (
          <div className="masked">
            <CircleHelp size={19} />
            先试着用自己的话回答
          </div>
        ) : cue.hint ? (
          <>
            <div className="sample">
              <p lang="en">{cue.hint}</p>
              <PlayButton p={p} id="hint" text={cue.hint} label="朗读提示" />
            </div>
            {p.settings.translation && <p className="meaning">{cue.hintZh}</p>}
            <div className="hint-actions">
              <button
                className="text-btn"
                disabled={p.busy}
                onClick={() => shadow({ text: cue.hint, replace: p.redo })}
                aria-label="跟读这句"
                title="跟读后查看发音评分和纠音建议"
              >
                <Mic size={16} />
                跟读这句 · 评分
              </button>
              {first && (
                <button
                  className="text-btn"
                  disabled={p.busy}
                  onClick={() => {
                    p.stopSound()
                    setAlternate(!alternate)
                  }}
                >
                  <RefreshCcw size={14} />
                  换个说法
                </button>
              )}
            </div>
          </>
        ) : p.refining ? (
          <div className="coach-skeleton" aria-label="正在生成提示">
            <i />
            <i />
          </div>
        ) : (
          <p className="meaning">用一句简单的英语回应 Milo，也可以请他重复问题。</p>
        )
      ) : (
        turn && (
          <>
            <div className="my-line">
              <span>你说</span>
              <span lang="en">{turn.human}</span>
              {p.recordings.has(turn.id) && (
                <PlayButton
                  p={p}
                  id={'mine-' + turn.id}
                  text={p.recordings.get(turn.id)!}
                  label="回听我的录音"
                />
              )}
            </div>
            {turn.answer.better && (
              <div className="sample correction">
                <p lang="en">{turn.answer.better}</p>
                <PlayButton p={p} id="better" text={turn.answer.better} label="朗读建议" />
              </div>
            )}
            {turn.answer.note && <p className="meaning">{turn.answer.note}</p>}
            {p.refining && (
              <div className="coach-skeleton" aria-label="正在生成表达建议">
                <i />
                <i />
              </div>
            )}
            {!p.refining && !turn.answer.note && !turn.answer.better && (
              <p className="meaning">这轮没有收到建议，可以回听自己的回答再练一次。</p>
            )}
            <div className="hint-actions feedback-actions">
              <ScoreLink turn={turn} disabled={p.busy} open={shadow} />
              <button className="text-btn" disabled={p.busy} onClick={p.repeat}>
                <RotateCcw size={15} />
                重说这一句
              </button>
              {turn.answer.better && (
                <button
                  className="text-btn"
                  disabled={p.busy}
                  onClick={() => shadow({ text: turn.answer.better, replace: true })}
                >
                  <Mic size={15} />
                  跟读建议
                </button>
              )}
            </div>
          </>
        )
      )}
    </section>
  )
}

export default function App() {
  const p = usePractice()
  const [settingsLocked, lockSettings] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [selected, setDetail] = useState<Session>()
  const detail = selected && [p.current, ...p.history].find((session) => session.id === selected.id)
  const [target, setTarget] = useState<Target>()
  function open(next: Panel) {
    if (next && p.busy) p.cancel()
    p.stopSound()
    if (next !== 'shadow') setTarget(undefined)
    setDetail(undefined)
    setPanel(next)
  }
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (panel || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return
      if (e.code === 'Escape') {
        if (p.redo && !p.busy && !p.sound) p.repeat()
        else p.cancel()
        return
      }
      if (
        e.code !== 'Space' ||
        (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable]'))
      )
        return
      if (
        e.target instanceof HTMLButtonElement &&
        e.target.matches(':focus-visible') &&
        !e.target.classList.contains('primary')
      )
        return
      e.preventDefault()
      if (!p.busy || p.phase === 'record') p.toggleMic()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })
  const close = () => open(null)
  return (
    <>
      <Header p={p} open={open} />
      <main className="container room">
        <Stage p={p} open={open} />
        <aside>
          <SceneCard p={p} open={open} />
          <Support
            p={p}
            shadow={(next) => {
              p.setProblem(undefined)
              setTarget(next)
              open('shadow')
              if (!next.turnId)
                void p.play('shadow', next.text, { ...p.settings, speed: Math.min(p.settings.speed, 0.85) })
            }}
            key={(p.current.turns.at(-1)?.id ?? p.current.id) + (p.redo ? '-redo' : '')}
          />
        </aside>
      </main>
      {panel && (
        <Dialog
          locked={settingsLocked}
          close={close}
          title={
            panel === 'history' && detail
              ? '练习详情'
              : panel === 'shadow' && target?.turnId
                ? '发音评分'
                : titles[panel]
          }
          wide={panel === 'scenes'}
          back={
            panel === 'history' && detail
              ? () => {
                  p.stopSound()
                  setDetail(undefined)
                }
              : undefined
          }
        >
          {panel === 'studio' && <PronunciationStudio p={p} />}
          {panel === 'shadow' && target && <Shadow p={p} target={target} close={close} />}
          {(panel === 'settings' || panel === 'services') && (
            <Configuration p={p} close={close} lock={lockSettings} showServices={panel === 'services'} />
          )}
          {panel === 'scenes' && <ScenePicker p={p} close={close} />}
          {panel === 'script' && (
            <SessionView
              p={p}
              session={p.current}
              onRepeat={
                p.current.turns.length
                  ? () => {
                      close()
                      p.repeat()
                    }
                  : undefined
              }
            />
          )}
          {panel === 'history' &&
            (detail ? (
              <SessionView
                p={p}
                session={detail}
                onDelete={() => {
                  p.stopSound()
                  p.removeSession(detail.id)
                  setDetail(undefined)
                }}
                practice={() => {
                  if (p.current.id !== detail.id) p.newSession(detail.scene, detail.level, detail.custom)
                  close()
                }}
              />
            ) : (
              <HistoryView p={p} show={setDetail} />
            ))}
          {panel === 'end' && (
            <div className="end-panel">
              <p>
                {p.current.turns.length
                  ? '对话和表达建议会保存在本机的练习记录中。结束后，本轮录音会立即清除。'
                  : '还没有说过英语，这次不会保存练习记录。'}
              </p>
              <div className="actions">
                <button className="button" onClick={close}>
                  继续练习
                </button>
                <button
                  className="button orange"
                  onClick={() => {
                    p.newSession(p.scene.id)
                    if (p.current.turns.length) {
                      setDetail(p.current)
                      setPanel('saved')
                    } else close()
                  }}
                >
                  结束练习
                </button>
              </div>
            </div>
          )}
          {panel === 'saved' && detail && <SessionView p={p} session={detail} practice={close} />}
        </Dialog>
      )}
    </>
  )
}
