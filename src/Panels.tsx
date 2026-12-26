import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Headphones,
  Mic,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import scenes from '../scenes.json'
import {
  completedGoals,
  levels,
  speakingTime,
  speedLabel,
  speeds,
  timeLabel,
  todaySeconds,
  voices,
  type Session,
  type Settings,
  type Voice,
} from './practice.ts'
import { Shadow, ScoreLink, type Target } from './Shadow.tsx'
import { ServiceEditor } from './ServiceEditor.tsx'
import { external, privacy, routeName } from './providers.ts'
import { PlayButton, SceneArt } from './Shared.tsx'
import type { Practice } from './usePractice.ts'

type Close = { close: () => void }

export function Dialog({
  title,
  close,
  children,
  wide,
  back,
  locked,
}: Close & {
  title: string
  children: ReactNode
  wide: boolean
  locked?: boolean
  back?: () => void
}) {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [title])
  return (
    <dialog
      ref={dialog}
      className={wide ? 'wide' : ''}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        if (!locked) close()
      }}
      onClick={(e) => {
        if (!locked && e.target === dialog.current) close()
      }}
    >
      <div className="dialog-inner">
        <header>
          {back && (
            <button className="icon-btn" aria-label="返回" onClick={back}>
              <ArrowLeft />
            </button>
          )}
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn" aria-label="关闭" disabled={locked} onClick={close}>
            <X size={21} />
          </button>
        </header>
        <div className="panel-body" ref={body}>
          {children}
        </div>
      </div>
    </dialog>
  )
}

export function Configuration({
  p,
  close,
  lock,
  showServices,
}: { p: Practice; lock: (value: boolean) => void; showServices: boolean } & Close) {
  const [dirty, setDirty] = useState(false)
  const [locked, setLocked] = useState(false)
  function setBusy(value: boolean) {
    setLocked(value)
    lock(value)
  }
  const [local, setLocal] = useState(p.settings)
  const [tab, setTab] = useState<'prefs' | 'services'>(showServices ? 'services' : 'prefs')
  const remote = external(p.services, 'speak')
  const activeVoice = p.services?.routes.speak
  const [error, setError] = useState('')
  async function refresh() {
    try {
      await p.reloadServices()
      setError('')
    } catch {
      setError('无法连接本机服务，请重试。')
    }
  }
  function update(changes: Partial<Settings>) {
    p.stopSound()
    setLocal((prev) => ({ ...prev, ...changes }))
  }
  function save() {
    p.change(local)
    close()
  }
  const serviceTab = tab === 'services'
  return (
    <>
      <div className="prefs-nav mode-tabs" role="group" aria-label="设置分类">
        <button
          disabled={locked}
          aria-pressed={tab === 'prefs'}
          onClick={() => {
            p.stopSound()
            setTab('prefs')
          }}
        >
          练习偏好
        </button>
        <button
          disabled={locked}
          className={dirty ? 'unsaved' : ''}
          aria-pressed={tab === 'services'}
          onClick={() => {
            p.stopSound()
            setTab('services')
            if (!p.services) void refresh()
          }}
        >
          AI 服务
        </button>
      </div>
      {p.services && (
        <ServiceEditor
          p={p}
          close={save}
          profile={p.services}
          active={serviceTab}
          lock={setBusy}
          onDirty={setDirty}
        />
      )}
      {serviceTab && !p.services && (
        <div className="empty">
          <p>{error || '正在读取服务设置…'}</p>
          <button className="text-btn" onClick={() => void refresh()}>
            重试
          </button>
        </div>
      )}
      {!serviceTab && (
        <form
          className="config-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (dirty) setTab('services')
            else save()
          }}
        >
          <div className="setting">
            <label htmlFor="voice">
              陪练声音<small>AI 合成语音</small>
            </label>
            <div className="voice-control">
              <button
                type="button"
                className="text-btn"
                onClick={() => void p.play('test', 'Hi, I’m Milo. Ready to practice together?', local)}
              >
                <Headphones size={16} />
                {p.sound === 'test' ? '停止' : '试听'}
              </button>
              {remote && activeVoice ? (
                <button
                  className="text-btn online-speaker"
                  type="button"
                  onClick={() => {
                    p.stopSound()
                    setTab('services')
                  }}
                >
                  {routeName(activeVoice)}
                  <ChevronRight size={14} />
                </button>
              ) : (
                <select
                  id="voice"
                  value={local.voice}
                  onChange={(e) => update({ voice: e.target.value as Voice })}
                >
                  {Object.entries(voices).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <div className="setting">
            <label htmlFor="rate">朗读语速</label>
            <select id="rate" value={local.speed} onChange={(e) => update({ speed: Number(e.target.value) })}>
              {speeds.map((item) => (
                <option key={item} value={item}>
                  {speedLabel(item)}
                </option>
              ))}
            </select>
          </div>
          <div className="setting">
            <label htmlFor="send">说完自动发送</label>
            <select
              id="send"
              value={local.silence}
              onChange={(e) => update({ silence: Number(e.target.value) })}
            >
              <option value={1.2}>停顿 1.2 秒</option>
              <option value={1.8}>停顿 1.8 秒</option>
              <option value={3}>停顿 3 秒</option>
              <option value={0}>手动发送</option>
            </select>
          </div>
          <div className="setting">
            <label htmlFor="auto">
              连续对话<small>手动开始后，Milo 说完会自动开启麦克风</small>
            </label>
            <button
              className="switch"
              id="auto"
              role="switch"
              aria-checked={local.continuous}
              type="button"
              onClick={() => update({ continuous: !local.continuous })}
            >
              <span />
            </button>
          </div>
          <div className="setting">
            <label htmlFor="zh">显示中文翻译</label>
            <button
              className="switch"
              id="zh"
              role="switch"
              aria-checked={local.translation}
              type="button"
              onClick={() => update({ translation: !local.translation })}
            >
              <span />
            </button>
          </div>
          <div className="setting">
            <label htmlFor="goal">每日开口目标</label>
            <select id="goal" value={local.goal} onChange={(e) => update({ goal: Number(e.target.value) })}>
              {[1, 3, 5, 10, 15, 20, 30].map((n) => (
                <option key={n} value={n}>
                  {n} 分钟
                </option>
              ))}
            </select>
          </div>
          <div className="privacy">
            <ShieldCheck size={18} />
            <p>
              {p.services ? privacy(p.services.routes) : '可在「AI 服务」中查看处理方式。'}
              本机录音仅供本轮回听。文字记录保存在当前应用或浏览器中，可随时删除。
            </p>
          </div>
          <button type="submit" className="button orange full">
            {dirty ? '检查并保存 AI 服务设置' : '保存设置'}
          </button>
        </form>
      )}
    </>
  )
}

const dateLabel = (ts: number) =>
  new Date(ts).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

function sessionScene(session: Session) {
  return session.custom ?? scenes.find((s) => s.id === session.scene) ?? scenes[0]
}

export function HistoryView({ p, show }: { p: Practice; show: (session: Session) => void }) {
  const sessions = [p.current, ...p.history].filter((s) => s.turns.length)
  const seconds = todaySeconds(sessions)
  const goal = p.settings.goal * 60
  return (
    <>
      <div className="summary">
        <div>
          <Mic size={19} />
          <strong>今日开口 {timeLabel(seconds)}</strong>
          <span>{seconds >= goal ? '已完成' : '目标 ' + p.settings.goal + ' 分钟'}</span>
        </div>
        <progress max={goal} value={Math.min(goal, seconds)} />
        <p>按保留记录中的说话时长估算，不计听音和等待时间。</p>
      </div>
      {sessions.length ? (
        <>
          <div className="session-list">
            {sessions.map((session) => (
              <button className="session-row" key={session.id} onClick={() => show(session)}>
                <SceneArt scene={session.custom?.art ?? session.scene} />
                <div>
                  <b>
                    {sessionScene(session).title} {session.id === p.current.id && <em>练习中</em>}
                  </b>
                  <span>
                    {dateLabel(session.started)} · {session.turns.length} 轮 ·{' '}
                    {timeLabel(speakingTime(session.turns))}
                  </span>
                </div>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
          <p className="muted panel-foot">本机保留当前练习和最近 50 次已结束的对话。</p>
        </>
      ) : (
        <div className="empty">
          <BookOpen size={34} />
          <b>还没有练习记录</b>
          <span>说出第一句英语后，就能在这里回顾对话。</span>
        </div>
      )}
    </>
  )
}

export function SessionView({
  p,
  session,
  practice,
  onDelete,
  onRepeat,
}: {
  p: Practice
  session: Session
  practice?: () => void
  onDelete?: () => void
  onRepeat?: () => void
}) {
  const [deleting, setDeleting] = useState(false)
  const [line, setLine] = useState<Target>()
  const doneReviewing = () => {
    p.stopSound()
    p.setProblem(undefined)
    setLine(undefined)
  }
  function review(next: Target) {
    p.stopSound()
    p.setProblem(undefined)
    setLine(next)
    if (!next.turnId)
      void p.play('shadow', next.text, { ...p.settings, speed: Math.min(p.settings.speed, 0.85) })
  }
  const scene = sessionScene(session)
  const current = session.id === p.current.id
  return (
    <>
      <div className="session-summary">
        <h3>
          {scene.title} <small>{levels[session.level]}</small>
        </h3>
        <span>
          开口 {timeLabel(speakingTime(session.turns))} · {session.turns.length} 轮 · 完成{' '}
          {completedGoals(session.turns).size}/3 个目标
        </span>
      </div>
      <div className="script">
        <div className="speech">
          <strong>Milo</strong>
          <div>
            <span lang="en">{scene.opening.en}</span>
            <PlayButton p={p} id="opening" text={scene.opening.en} label="朗读开场白" />
          </div>
          {p.settings.translation && <p>{scene.opening.zh}</p>}
        </div>
        {session.turns.map((turn) => (
          <div key={turn.id}>
            <div className="speech learner">
              <strong>我</strong>
              <div>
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
                <div className="revision">
                  <span lang="en">{turn.answer.better}</span>
                  <PlayButton p={p} id={'better-' + turn.id} text={turn.answer.better} label="朗读建议" />
                </div>
              )}
              {turn.answer.note && <p>{turn.answer.note}</p>}
              <div className="review-tools">
                <ScoreLink turn={turn} open={review} history={!p.recordings.has(turn.id)} />
                {turn.answer.better && (
                  <button
                    className="text-btn review-line"
                    onClick={() => review({ text: turn.answer.better, review: true, replace: false })}
                  >
                    <Mic size={15} />
                    跟读改进后的句子
                  </button>
                )}
              </div>
            </div>
            <div className="speech">
              <strong>Milo</strong>
              <div>
                <span lang="en">{turn.answer.en}</span>
                <PlayButton p={p} id={'reply-' + turn.id} text={turn.answer.en} label="朗读回答" />
              </div>
              {p.settings.translation && <p>{turn.answer.zh}</p>}
            </div>
          </div>
        ))}
      </div>
      {(onRepeat || practice) && (
        <footer className="recap-actions">
          {onRepeat && (
            <button className="button full" onClick={onRepeat}>
              <RotateCcw size={17} />
              重说上一句
            </button>
          )}
          {practice &&
            (deleting ? (
              <>
                <p className="warning">删除后无法恢复这次对话和对应的练习时长。</p>
                <div className="actions">
                  <button className="button" onClick={() => setDeleting(false)}>
                    取消
                  </button>
                  <button className="button danger" onClick={onDelete}>
                    确认删除
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="actions">
                  {onDelete && (
                    <button className="text-btn danger-text" onClick={() => setDeleting(true)}>
                      <Trash2 size={16} />
                      删除记录
                    </button>
                  )}
                  <button className="button orange" onClick={practice}>
                    {current ? '继续练习' : '再练一次'}
                  </button>
                </div>
                {!current && p.current.turns.length > 0 && (
                  <p className="muted panel-foot">再练一次会保存当前对话，开始一轮新练习。</p>
                )}
              </>
            ))}
        </footer>
      )}
      {line && (
        <Dialog title={line.turnId ? '发音评分' : '跟读建议'} close={doneReviewing} wide={false}>
          <Shadow p={p} target={line} close={doneReviewing} />
        </Dialog>
      )}
    </>
  )
}
