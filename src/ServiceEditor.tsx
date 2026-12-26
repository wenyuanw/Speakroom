import { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Check,
  CircleCheck,
  Cloud,
  HardDrive,
  KeyRound,
  LoaderCircle,
  MessagesSquare,
  Mic,
  ShieldCheck,
  Trash2,
  Volume2,
} from 'lucide-react'
import * as api from './api.ts'
import {
  kinds,
  kindNames,
  providers,
  providerNames,
  routeFor,
  routeName,
  account,
  endpoint,
  privacy,
  type Kind,
  type Endpoint,
  type KeyUpdate,
  type ProviderID,
  type Route,
  type Services,
} from './providers.ts'
import type { Practice } from './usePractice.ts'
import { unlockAudio } from './sound.ts'

const icons = { chat: MessagesSquare, listen: Mic, speak: AudioLines }
const detail = {
  chat: '负责出题、接话、判断目标和给出表达建议。',
  listen: '把你说的英语转成文字，用于对话和跟读对照。',
  speak: '朗读 Milo 的回答、开口提示和表达建议。声音由 AI 合成。',
}
const protocols = {
  chat: '/chat/completions',
  listen: '/audio/transcriptions',
  speak: '/audio/speech',
}
const message = (error: unknown) =>
  error instanceof DOMException && error.name === 'TimeoutError'
    ? '请求超时，请检查网络或更换服务。'
    : error instanceof Error
      ? error.message
      : '未能保存设置，请重试。'

function normalized(route: Route): Route {
  return { ...route, ...endpoint(route), model: route.model.trim(), voice: route.voice.trim() }
}
function localAddress(route: Route) {
  try {
    return (
      route.provider === 'custom' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(new URL(route.base).hostname)
    )
  } catch {
    return false
  }
}

export function ServiceEditor({
  p,
  profile,
  close,
  active,
  lock,
  onDirty,
}: {
  p: Practice
  profile: Services
  close: () => void
  active: boolean
  lock: (value: boolean) => void
  onDirty: (value: boolean) => void
}) {
  const [routes, setRoutes] = useState(profile.routes)
  const [kind, setKind] = useState<Kind>(profile.missing[0] ?? 'chat')
  const [keys, setKeys] = useState<Record<string, KeyUpdate>>({})
  const [remember, setRemember] = useState(true)
  const [pending, setPending] = useState<'' | 'checking' | 'saving' | 'forgetting'>('')
  const [error, setError] = useState('')
  const [outdated, setOutdated] = useState(false)
  const notice = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [feedback, setFeedback] = useState('')
  const [confirm, setConfirm] = useState('')
  const [manage, setManage] = useState(false)
  const test = useRef<AbortController | null>(null)
  const savedChoices = useRef(new Map<string, Route>())
  const selected = routes[kind]
  const { provider } = selected
  const spec = providers[provider]
  const local = provider === 'local'
  const id = account(selected)
  const secret = keys[id]?.value ?? ''
  const known = profile.saved.some((item) => account(item) === id)
  const inSession = profile.session.some((item) => account(item) === id)
  const stored = [...new Map([...profile.saved, ...profile.session].map((e) => [account(e), e])).values()]
  const busy = !!pending
  const online = kinds.some((k) => routes[k].provider !== 'local')
  const dirty = kinds.some((k) => {
    const route = routes[k]
    const original = profile.routes[k]
    return (
      account(route) !== account(original) ||
      route.model !== original.model ||
      route.voice !== original.voice ||
      !!keys[account(route)]?.value.trim()
    )
  })
  useEffect(() => onDirty(dirty), [onDirty, dirty])
  useEffect(() => {
    if (active) {
      const panel = body.current?.closest('.panel-body')
      if (panel) panel.scrollTop = 0
    } else {
      test.current?.abort()
      setFeedback('')
      setConfirm('')
    }
  }, [active])
  useEffect(() => {
    if (active && (error || feedback)) notice.current?.scrollIntoView({ block: 'nearest' })
  }, [error, feedback, active])
  const { stopSound } = p
  useEffect(
    () => () => {
      test.current?.abort()
      stopSound()
    },
    [stopSound],
  )

  function report(e: unknown) {
    if (e instanceof api.SettingsChanged) setOutdated(true)
    setError(message(e))
  }
  async function reload() {
    setPending('saving')
    lock(true)
    try {
      const next = await p.reloadServices()
      setRoutes(next.routes)
      setKeys({})
      setManage(false)
      savedChoices.current.clear()
      resetNotices()
      setOutdated(false)
      setFeedback('已载入最新服务设置。')
    } catch (e) {
      report(e)
    } finally {
      setPending('')
      lock(false)
    }
  }
  function resetNotices() {
    test.current?.abort()
    setError('')
    setFeedback('')
    setConfirm('')
    stopSound()
  }
  function change(next: Partial<Route>) {
    resetNotices()
    const value = { ...selected, ...next }
    savedChoices.current.set(kind + ':' + value.provider, value)
    setRoutes((prev) => ({ ...prev, [kind]: value }))
  }
  function switchTo(next: ProviderID) {
    const cache = savedChoices.current
    cache.set(kind + ':' + selected.provider, selected)
    const route = cache.get(kind + ':' + next) ?? routeFor(kind, next)
    if ((next === 'qwen' || next === 'custom') && !cache.has(kind + ':' + next)) {
      const existing = Object.values(routes).find((r) => r.provider === next)
      if (existing) route.base = existing.base
    }
    setRemember(true)
    change(route)
  }
  function editKey(value: string, persist = keys[id]?.remember ?? remember) {
    resetNotices()
    setKeys((prev) => ({ ...prev, [id]: { ...endpoint(selected), value, remember: persist } }))
  }
  function validate(k: Kind) {
    const route = normalized(routes[k])
    const identity = account(route)
    if (route.provider === 'local') return true
    let issue = ''
    try {
      const url = new URL(route.base)
      if (
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && localAddress(route))) ||
        url.username ||
        url.password ||
        url.hash ||
        url.search
      )
        throw new Error()
      if (
        route.provider === 'custom' &&
        /\/(chat\/completions|audio\/(speech|transcriptions))$/.test(route.base)
      ) {
        issue = '只填基础地址，去掉末尾的 ' + protocols[k] + '。'
      }
    } catch {
      issue = '请填写 HTTPS 基础地址。本机服务可以用 http://127.0.0.1。'
    }
    if (!issue && !route.model) issue = '请填写模型名称。'
    if (!issue && k === 'speak' && providers[route.provider].voice && !route.voice) issue = '请填写音色 ID。'
    if (
      !issue &&
      !localAddress(route) &&
      !keys[identity]?.value.trim() &&
      !stored.some((item) => account(item) === identity)
    )
      issue = '请填入 ' + providers[route.provider].name + ' 的 API Key。'
    if (issue) {
      setKind(k)
      setError(issue)
      return false
    }
    return true
  }
  async function save() {
    resetNotices()
    if (!kinds.every(validate)) return
    setPending('saving')
    lock(true)
    try {
      const used = new Set(Object.values(routes).map(account))
      const updates = Object.values(keys)
        .filter((item) => used.has(account(item)) && item.value.trim())
        .map((item) => ({ ...item, value: item.value.trim() }))
      const result = await api.configure(
        {
          chat: normalized(routes.chat),
          listen: normalized(routes.listen),
          speak: normalized(routes.speak),
        },
        updates,
      )
      p.setServices(result)
      setKeys({})
      close()
    } catch (e) {
      report(e)
    } finally {
      setPending('')
      lock(false)
    }
  }
  async function check() {
    resetNotices()
    if (!validate(kind)) return
    if (kind === 'speak') unlockAudio()
    const controller = new AbortController()
    test.current = controller
    setPending('checking')
    try {
      const result = await api.check(
        kind,
        normalized(selected),
        secret.trim() || undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(55000)]),
      )
      if (controller.signal.aborted) return
      if (typeof result === 'string') setFeedback(result)
      else {
        setFeedback('连接成功，正在播放测试音频。')
        void p.play('check', result).then((played) => {
          if (!controller.signal.aborted) setFeedback(played ? '测试音频播放完成。' : '已停止试听。')
        })
      }
    } catch (e) {
      if (!controller.signal.aborted) report(e)
    } finally {
      if (test.current === controller) setPending('')
    }
  }
  async function remove(item: Endpoint) {
    const ref = account(item)
    if (confirm !== ref) {
      setConfirm(ref)
      return
    }
    setPending('forgetting')
    lock(true)
    try {
      const data = await api.forget(item)
      p.setServices(data)
      setRoutes((prev) => ({
        chat: account(prev.chat) === ref ? routeFor('chat', 'local') : prev.chat,
        listen: account(prev.listen) === ref ? routeFor('listen', 'local') : prev.listen,
        speak: account(prev.speak) === ref ? routeFor('speak', 'local') : prev.speak,
      }))
      setKeys((prev) => {
        const next = { ...prev }
        delete next[ref]
        return next
      })
      setConfirm('')
      setFeedback('已删除密钥，关联服务已切回本机。')
    } catch (e) {
      report(e)
    } finally {
      setPending('')
      lock(false)
    }
  }

  if (!active) return null
  return (
    <div className="services" ref={body}>
      <div className="kind-buttons" role="group" aria-label="配置功能">
        {kinds.map((k) => {
          const Icon = icons[k]
          return (
            <button
              key={k}
              className="kind"
              aria-pressed={k === kind}
              disabled={busy}
              aria-label={kindNames[k]}
              onClick={() => {
                resetNotices()
                setKind(k)
                setManage(false)
                setRemember(true)
              }}
            >
              <b>
                <Icon size={16} />
                {kindNames[k]}
              </b>
              <small>{routeName(routes[k])}</small>
            </button>
          )
        })}
      </div>
      <p className="service-detail">{detail[kind]}</p>
      <fieldset className="connection" disabled={busy}>
        <label>
          服务商
          <select
            aria-label="服务商"
            value={provider}
            onChange={(e) => switchTo(e.target.value as ProviderID)}
          >
            {providerNames
              .filter((name) => kind in providers[name])
              .map((name) => (
                <option key={name} value={name}>
                  {providers[name].name}
                </option>
              ))}
          </select>
        </label>
        {local ? (
          <div className="local-engine">
            <HardDrive size={18} />
            <strong>{spec[kind]}</strong>
            <span>无需 API Key</span>
          </div>
        ) : (
          <>
            {(provider === 'custom' || provider === 'qwen') && (
              <div>
                <label>
                  {provider === 'qwen' ? '服务域名' : 'Base URL'}
                  <input
                    value={selected.base}
                    aria-label="Base URL"
                    autoCapitalize="off"
                    autoComplete="off"
                    placeholder="https://example.com/v1"
                    spellCheck={false}
                    onChange={(e) => change({ base: e.target.value })}
                  />
                </label>
                <small>
                  {provider === 'qwen'
                    ? '可填写百炼业务空间的 HTTPS 域名，无需路径。'
                    : '自动追加 ' + protocols[kind] + '。'}
                </small>
              </div>
            )}
            <div className="model-row">
              <label>
                模型名称
                <input
                  value={selected.model}
                  onChange={(e) => change({ model: e.target.value })}
                  autoCapitalize="off"
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="输入模型 ID"
                />
              </label>
              {kind === 'speak' && spec.voice && (
                <label>
                  音色 ID
                  {spec.voices && selected.model.includes('realtime') ? (
                    <select value={selected.voice} onChange={(e) => change({ voice: e.target.value })}>
                      {spec.voices.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={selected.voice}
                      onChange={(e) => change({ voice: e.target.value })}
                      placeholder="Voice ID"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  )}
                </label>
              )}
            </div>
            <div>
              <label>
                <span>
                  API Key {inSession ? <em>本次已填写</em> : known ? <em>已保存在钥匙串</em> : null}
                </span>
                <input
                  aria-label="API Key"
                  type="password"
                  value={secret}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={
                    known || inSession
                      ? '留空沿用现有密钥'
                      : localAddress(selected)
                        ? '本机接口可留空'
                        : '粘贴密钥，同一服务可共用'
                  }
                  onChange={(e) => editKey(e.target.value)}
                />
              </label>
              {((!known && !inSession) || secret) && (
                <label className="remember-key">
                  <input
                    type="checkbox"
                    checked={keys[id]?.remember ?? remember}
                    onChange={(e) => {
                      setRemember(e.target.checked)
                      editKey(secret, e.target.checked)
                    }}
                  />
                  将密钥保存在 Mac 钥匙串
                </label>
              )}
              {secret && !keys[id]?.remember && (
                <small>
                  {known ? '临时密钥只在本次运行期间替代已存密钥。' : '重启服务后需要重新输入密钥。'}
                </small>
              )}
            </div>
          </>
        )}
      </fieldset>
      {!local && (
        <div className="connection-test">
          {pending === 'checking' ? (
            <button className="text-btn" onClick={() => test.current?.abort()}>
              <LoaderCircle size={16} className="spin" />
              取消测试
            </button>
          ) : p.sound === 'check' ? (
            <button className="text-btn" onClick={stopSound}>
              停止试听
            </button>
          ) : (
            <button className="text-btn" onClick={check} disabled={busy}>
              {kind === 'speak' ? <Volume2 size={16} /> : <CircleCheck size={16} />}
              {kind === 'speak' ? '测试并试听' : '测试连接'}
            </button>
          )}
          <small>仅发送测试样例，可能产生费用。</small>
        </div>
      )}
      <div ref={notice}>
        {feedback && (
          <div className="service-success" role="status">
            <Check size={15} />
            {feedback}
          </div>
        )}
        {error && (
          <div className="problem" role="alert">
            {error}
          </div>
        )}
        {outdated && (
          <button className="text-btn reload-settings" disabled={busy} onClick={reload}>
            放弃本页修改，载入最新设置
          </button>
        )}
      </div>
      {stored.length > 0 && (
        <div className="stored-keys">
          <button
            className="text-btn"
            disabled={busy}
            onClick={() => {
              resetNotices()
              setManage(!manage)
            }}
            aria-expanded={manage}
          >
            <KeyRound size={14} />
            管理密钥 · {stored.length}
          </button>
          {manage &&
            stored.map((item) => (
              <div key={account(item)}>
                <div>
                  <b>{providers[item.provider].name}</b>
                  <small>{item.base}</small>
                </div>
                <button className="text-btn danger-text" disabled={busy} onClick={() => remove(item)}>
                  <Trash2 size={14} />
                  {confirm === account(item) ? '确认删除' : '删除'}
                </button>
              </div>
            ))}
          {confirm && <small>删除后，所有使用该密钥的功能立即切回本机。</small>}
        </div>
      )}
      <div className="privacy">
        {online ? <Cloud size={18} /> : <ShieldCheck size={18} />}
        <p>
          {privacy(routes)}
          {online ? '启用后按所选服务计费。' : ''}设置在本机各窗口共用。
        </p>
      </div>
      <div className="service-actions actions">
        {online && (
          <button
            className="text-btn"
            disabled={busy}
            onClick={() => {
              resetNotices()
              setRoutes({
                chat: routeFor('chat', 'local'),
                listen: routeFor('listen', 'local'),
                speak: routeFor('speak', 'local'),
              })
            }}
          >
            <HardDrive size={15} />
            全部用本机
          </button>
        )}
        <button className="button orange" disabled={busy || outdated} onClick={save}>
          {pending === 'saving' ? (
            <>
              <LoaderCircle className="spin" size={15} />
              保存中
            </>
          ) : (
            '保存并启用'
          )}
        </button>
      </div>
    </div>
  )
}
