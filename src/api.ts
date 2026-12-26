import { completedGoals, turnsForContext } from './practice.ts'
import type { Kind, Route, Routes, Services, KeyUpdate, Endpoint } from './providers.ts'
import type { Reply, Session, Settings, CustomScene, Level, Plan } from './practice.ts'
import type { Assessment } from './pronunciation.ts'

type ModelState = 'loading' | 'ready' | 'error'
export type Health = { teacher: ModelState; voice: ModelState }

let currentVersion = ''
export const serviceVersion = () => currentVersion
export function selectServices(services: Services) {
  currentVersion = services.version
}
export class SettingsChanged extends Error {}

async function request(path: string, options: RequestInit) {
  let response: Response
  try {
    const headers = new Headers(options.headers)
    if (currentVersion && options.method === 'POST') headers.set('X-Speakroom-Version', currentVersion)
    response = await fetch('/api/' + path, { ...options, headers })
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new Error('无法连接本机陪练服务，请重新运行启动脚本。')
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    if (response.status === 409) throw new SettingsChanged('服务设置已更改，请重新载入。')
    throw new Error(typeof data?.detail === 'string' ? data.detail : '本机服务暂时不可用，请重试。')
  }
  return response
}

function postJson(path: string, payload: unknown, signal: AbortSignal) {
  return request(path, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export async function health(): Promise<Health> {
  const res = await request('health', { signal: AbortSignal.timeout(5000) })
  return res.json()
}

export async function listen(
  pcm: Int16Array<ArrayBuffer>,
  signal: AbortSignal,
): Promise<{ text: string; seconds: number }> {
  const response = await request('listen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: pcm.buffer,
    signal,
  })
  return response.json()
}

export async function assess(
  pcm: Int16Array<ArrayBuffer>,
  text: string,
  signal: AbortSignal,
): Promise<Assessment> {
  const response = await request('pronunciation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Blob([JSON.stringify({ text }), '\n', pcm]),
    signal,
  })
  return response.json()
}

// The live score and the detail view may request exactly the same recording.
// Weak keys keep the lifetime tied to the in-memory recording, never the book.
const turnScores = new WeakMap<Int16Array<ArrayBuffer>, { text: string; job: Promise<Assessment> }>()
export function assessTurn(pcm: Int16Array<ArrayBuffer>, text: string) {
  const previous = turnScores.get(pcm)
  if (previous?.text === text) return previous.job
  const job = assess(pcm, text, AbortSignal.timeout(30000)).catch((error) => {
    if (turnScores.get(pcm)?.job === job) turnScores.delete(pcm)
    throw error
  })
  turnScores.set(pcm, { text, job })
  return job
}

export async function speak(text: string, settings: Settings, signal: AbortSignal) {
  const res = await postJson('speak', { text, speed: settings.speed, voice: settings.voice }, signal)
  return res.arrayBuffer()
}

export async function coach(
  session: Session,
  text: string,
  redo: boolean,
  signal: AbortSignal,
  onSpeech: (line: string, completed: number[]) => void,
  onCue: (cue: Reply) => void,
): Promise<Reply> {
  const response = await postJson(
    'coach',
    {
      scene: session.scene,
      custom: session.custom,
      level: session.level,
      text,
      completed: [...completedGoals(redo ? session.turns.slice(0, -1) : session.turns)],
      history: turnsForContext(session, redo),
    },
    signal,
  )
  let spoken = false
  for await (const event of streamEvents<{
    speaking?: string
    completed?: number[]
    exchange?: Reply
    result?: Reply
  }>(response)) {
    const line = event.speaking || event.exchange?.en || event.result?.en
    if (!spoken && line) {
      spoken = true
      onSpeech(line, event.completed ?? event.exchange?.completed ?? event.result?.completed ?? [])
    }
    if (event.exchange) onCue({ ...event.exchange, note: '', better: '' })
    if (event.result) return event.result
  }
  throw new Error('对话连接中断，请重试。')
}

async function* streamEvents<T>(response: Response): AsyncGenerator<T> {
  if (!response.body) throw new Error('没有收到回答，请重试。')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      pending += value ?? ''
      const lines = pending.split('\n')
      pending = done ? '' : (lines.pop() ?? '')
      for (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.error) throw new Error(event.error)
        yield event
      }
      if (done) break
    }
  } finally {
    reader.releaseLock()
  }
}

export async function createScene(
  topic: string,
  level: Level,
  variation: number,
  avoid: string,
  signal: AbortSignal,
  onPlan: (plan: Plan) => void,
): Promise<CustomScene> {
  const response = await postJson('scenes', { topic, level, variation, avoid }, signal)
  for await (const event of streamEvents<{ plan?: Plan; result?: CustomScene }>(response)) {
    if (event.plan) onPlan(event.plan)
    if (event.result) return event.result
  }
  throw new Error('场景生成中断，请重试。')
}

async function serviceState(response: Response): Promise<Services> {
  const services: Services = await response.json()
  return services
}
export async function getServices() {
  return serviceState(await request('services', { signal: AbortSignal.timeout(8000) }))
}
export async function configure(routes: Routes, keys: KeyUpdate[]) {
  return serviceState(await postJson('services', { routes, keys }, AbortSignal.timeout(60000)))
}
export async function forget(endpoint: Endpoint) {
  return serviceState(await postJson('services/forget', endpoint, AbortSignal.timeout(60000)))
}
export async function check(
  kind: Kind,
  route: Route,
  key: string | undefined,
  signal: AbortSignal,
): Promise<string | ArrayBuffer> {
  const result = await postJson('services/check', { kind, route, key }, signal)
  if (result.headers.get('content-type')?.includes('audio/')) return result.arrayBuffer()
  return (await result.json()).message
}
