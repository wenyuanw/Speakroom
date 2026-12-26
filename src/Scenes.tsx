import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Cloud,
  Dices,
  FolderHeart,
  HardDrive,
  LoaderCircle,
  Mic,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import scenes from '../scenes.json'
import { drawTopic } from './topics.ts'
import { createScene } from './api.ts'
import { levels, type CustomScene, type Plan, type Level, type Scene } from './practice.ts'
import { external, routeName } from './providers.ts'
import { SceneArt, PlayButton } from './Shared.tsx'
import type { Practice } from './usePractice.ts'

const examples = [
  ['退换商品', '我想在国外的商店退一双不合脚的鞋'],
  ['谈加薪', '我想和主管谈加薪，说明自己最近负责的新项目'],
  ['电话改约', '给牙医诊所打电话，把周三的预约改到周五'],
  ['认识新朋友', '在大学里认识一位新同学，聊聊各自喜欢的运动'],
  ['餐厅点餐', '在意大利餐厅点一份意面，告诉服务员我对花生过敏'],
  ['介绍家乡', '向外国游客介绍家乡最有特色的一道小吃'],
  ['机场打车', '从机场打车到酒店，途中想在便利店停一下'],
  ['团队协作', '我需要跟同事解释为什么没能按时完成项目，并约定新日期'],
  ['讨论电影', '和朋友用英语讨论一部最近看过的电影，比较喜欢的角色'],
]
type Tab = 'builtIn' | 'create' | 'library'
const tabs = { builtIn: '精选场景', create: 'AI 定制', library: '我的场景' }

export function ScenePicker({ p, close }: { p: Practice; close: () => void }) {
  const [tab, setTab] = useState<Tab>('builtIn')
  const [level, setLevel] = useState(p.settings.level)
  const [topic, setTopic] = useState('')
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState('')
  const [plan, setPlan] = useState<Plan>()
  const [result, setResult] = useState<CustomScene>()
  const [pending, setPending] = useState(false)
  const [deleting, setDeleting] = useState('')
  const [variation, setVariation] = useState(0)
  const previous = useRef('')
  const task = useRef<AbortController | null>(null)
  const preview = useRef<HTMLDivElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const remote = external(p.services, 'chat')
  const model = p.services?.routes.chat
  const saved = result && p.library.some((item) => item.id === result.id)
  useEffect(
    () => () => {
      task.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (tab === 'create' && !result && window.matchMedia('(pointer:fine) and (min-width:680px)').matches)
      textarea.current?.focus({ preventScroll: true })
  }, [tab, result])
  useEffect(() => {
    if (result && tab === 'create' && window.innerWidth < 680) {
      preview.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [result, tab])
  function cancel() {
    task.current?.abort()
    task.current = null
    setPending(false)
    setPlan(result)
  }
  function reset(value: string) {
    setTopic(value)
    setVariation(0)
    setError('')
    setPlan(undefined)
    setResult(undefined)
    p.stopSound()
  }
  function switchTab(next: Tab) {
    if (next === tab) return
    cancel()
    p.stopSound()
    setDeleting('')
    setTab(next)
  }
  function practice(scene: Scene, custom?: CustomScene) {
    if (scene.id !== p.scene.id) p.newSession(scene.id, level, custom)
    else p.change({ level })
    close()
    window.scrollTo({ top: 0 })
    void p.play('milo', scene.id === p.scene.id ? p.cue.en : scene.opening.en)
  }
  async function generate() {
    if (pending || topic.trim().length === 1) return
    const description = topic.trim() || drawTopic(level, previous.current)
    if (!topic.trim()) setTopic(description)
    previous.current = description
    p.stopSound()
    setPending(true)
    setError('')
    setPlan(undefined)
    const job = new AbortController()
    task.current = job
    try {
      const scene = await createScene(
        description,
        level,
        variation,
        result?.opening.en ?? '',
        AbortSignal.any([job.signal, AbortSignal.timeout(75000)]),
        (next) => {
          if (!job.signal.aborted) setPlan(next)
        },
      )
      if (job.signal.aborted) return
      setVariation((prev) => prev + 1)
      setResult(scene)
    } catch (e) {
      if (job.signal.aborted) return
      setPlan(result)
      // Retrying the same prompt with greedy decoding can reproduce a malformed plan.
      setVariation((prev) => prev + 1)
      setError(
        e instanceof DOMException && e.name === 'TimeoutError'
          ? '生成超时，请重试。'
          : e instanceof Error
            ? e.message
            : '暂时没能生成场景，请重试。',
      )
    } finally {
      if (task.current === job) {
        setPending(false)
        task.current = null
      }
    }
  }
  const previewScene = pending ? plan : result

  return (
    <>
      <div className="scene-tabs">
        <div className="mode-tabs" role="group" aria-label="场景来源">
          {(Object.keys(tabs) as Tab[]).map((key) => (
            <button key={key} aria-pressed={tab === key} onClick={() => switchTab(key)}>
              {key === 'create' && <Sparkles size={15} />}
              {tabs[key]}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="对话难度">
          {(Object.keys(levels) as Level[]).map((key) => (
            <button
              key={key}
              disabled={pending}
              onClick={() => {
                setLevel(key)
                if (tab === 'create' && key !== level) reset(topic)
              }}
              aria-pressed={level === key}
            >
              {levels[key]}
            </button>
          ))}
        </div>
      </div>
      {tab === 'builtIn' && (
        <div className="scene-grid">
          {scenes.map((scene) => (
            <button
              key={scene.id}
              className={'scene-option ' + (scene.id === p.scene.id ? 'chosen' : '')}
              onClick={() => practice(scene)}
            >
              <SceneArt scene={scene.id} />
              <div className="option-line">
                <b>{scene.title}</b>
                {p.scene.id === scene.id ? <Check size={17} /> : <ChevronRight size={16} />}
              </div>
            </button>
          ))}
        </div>
      )}
      {tab === 'create' && (
        <div className="creator">
          <div className="brief">
            <div className="topic-heading">
              <label htmlFor="topic">今天想练什么？</label>
              {topic && (
                <button
                  className="text-btn"
                  disabled={pending}
                  onClick={() => {
                    reset('')
                    textarea.current?.focus()
                  }}
                >
                  清空
                </button>
              )}
            </div>
            <div className="prompt-box">
              <textarea
                id="topic"
                maxLength={200}
                value={topic}
                ref={textarea}
                disabled={pending}
                placeholder="用中文或英文描述一个情境，比如在国外退一双不合脚的鞋。"
                onChange={(e) => reset(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void generate()
                  }
                }}
              />
              <small>{topic.length} / 200</small>
            </div>
            <div className="ideas-title">
              <span>试试这些话题</span>
              <button
                className="text-btn"
                disabled={pending}
                onClick={() => setOffset((offset + 3) % examples.length)}
              >
                <RefreshCw size={13} />
                换一组
              </button>
            </div>
            <div className="ideas">
              {examples.slice(offset, offset + 3).map(([name, value]) => (
                <button key={name} disabled={pending} onClick={() => reset(value)}>
                  {name}
                </button>
              ))}
            </div>
            <p className="provider-caption">
              {remote ? <Cloud size={15} /> : <HardDrive size={15} />}
              {remote && model ? '发送描述给 ' + routeName(model) + '，可能产生费用' : '本机 Qwen · 无需联网'}
            </p>
            {error && (
              <div className="problem" role="alert">
                {error}
              </div>
            )}
            {pending ? (
              <button className="button full" onClick={cancel}>
                <X size={16} />
                取消生成
              </button>
            ) : (
              <button
                className={'button full ' + (!result ? 'orange' : '')}
                disabled={topic.trim().length === 1}
                onClick={() => void generate()}
              >
                {result ? (
                  <>
                    <RefreshCw size={16} />
                    换一版
                  </>
                ) : topic.trim() ? (
                  <>
                    <Sparkles size={17} />
                    生成场景
                  </>
                ) : (
                  <>
                    <Dices size={18} />
                    随机生成场景
                  </>
                )}
              </button>
            )}
          </div>
          <div className={'created ' + (!previewScene ? 'waiting' : '')} ref={preview} aria-live="polite">
            {previewScene ? (
              <>
                <SceneArt scene={previewScene.art} />
                <div className="scene-summary">
                  <h3>{previewScene.title}</h3>
                  <div className="roles">
                    <span>你 · {previewScene.learner}</span>
                    <span>Milo · {previewScene.role}</span>
                  </div>
                  <ol>
                    {previewScene.goals.map((goal, i) => (
                      <li key={i}>
                        <b>{i + 1}</b>
                        {goal.title}
                      </li>
                    ))}
                  </ol>
                  {pending || !result ? (
                    <div className="creating">
                      <LoaderCircle size={15} className="spin" />
                      正在准备英文开场和示范…
                    </div>
                  ) : (
                    <>
                      <div className="created-question">
                        <span lang="en">{result.opening.en}</span>
                        <PlayButton p={p} id="generated" text={result.opening.en} label="试听开场白" />
                      </div>
                      {p.settings.translation && <p className="created-zh">{result.opening.zh}</p>}
                      <div className="actions">
                        <button className="text-btn" disabled={saved} onClick={() => p.rememberScene(result)}>
                          {saved ? (
                            <>
                              <Check size={15} />
                              已保存
                            </>
                          ) : (
                            '只保存'
                          )}
                        </button>
                        <button
                          className="button orange"
                          onClick={() => {
                            if (!saved) p.rememberScene(result)
                            practice(result, result)
                          }}
                        >
                          <Mic size={17} />
                          {saved ? '开始练习' : '保存并开始'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <img src="/art/milo.png" alt="" />
                {pending ? (
                  <>
                    <div className="creating">
                      <LoaderCircle className="spin" size={16} />
                      正在设计对话角色和目标…
                    </div>
                    <p>生成后就能试听开场白</p>
                  </>
                ) : (
                  <>
                    <b>Milo 陪你预演真实对话</b>
                    <p>
                      描述你想练的情境，或让我随机出题
                      <br />
                      我会准备角色、目标和示范回答
                    </p>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {tab === 'library' &&
        (p.library.length ? (
          <div className="library">
            {p.library.map((scene) => (
              <div key={scene.id} className="library-row">
                <button className="session-row" onClick={() => practice(scene, scene)}>
                  <SceneArt scene={scene.art} />
                  <div>
                    <b>{scene.title}</b>
                    <span>
                      你 · {scene.learner}　Milo · {scene.role}
                    </span>
                  </div>
                  <ArrowRight size={17} />
                </button>
                {deleting === scene.id ? (
                  <div className="confirm-remove">
                    <button className="text-btn" onClick={() => setDeleting('')}>
                      取消
                    </button>
                    <button
                      className="text-btn danger-text"
                      onClick={() => {
                        p.removeScene(scene.id)
                        setDeleting('')
                      }}
                    >
                      确认移除
                    </button>
                  </div>
                ) : (
                  <button
                    className="icon-btn"
                    title="移除场景"
                    aria-label={'移除' + scene.title}
                    onClick={() => setDeleting(scene.id)}
                  >
                    <Trash2 size={17} />
                  </button>
                )}
              </div>
            ))}
            <p className="muted panel-foot">本机保留最近保存的 50 个场景。移除场景会保留已有的练习记录。</p>
          </div>
        ) : (
          <div className="empty library-empty">
            <FolderHeart size={36} />
            <b>还没有定制场景</b>
            <span>收藏一个你真正想开口的情境。</span>
            <button className="button orange" onClick={() => switchTab('create')}>
              <Sparkles size={16} />
              定制第一个场景
            </button>
          </div>
        ))}
      {p.current.turns.length > 0 && (
        <p className="muted panel-foot">切换到其他场景会保存本轮文字记录，清除本轮录音。</p>
      )}
    </>
  )
}
