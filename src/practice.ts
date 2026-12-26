import type { ScoreSummary } from './pronunciation.ts'

export type Level = 'easy' | 'normal' | 'challenge'
export type Voice = 'af_heart' | 'am_michael' | 'bf_emma' | 'bm_george'
export type Settings = {
  level: Level
  speed: number
  voice: Voice
  continuous: boolean
  translation: boolean
  goal: number
  silence: number
}

export const defaultSettings: Settings = {
  level: 'easy',
  speed: 1,
  voice: 'af_heart',
  continuous: false,
  translation: true,
  goal: 5,
  silence: 1.8,
}

export const voices: Record<Voice, string> = {
  af_heart: '美式女声',
  am_michael: '美式男声',
  bf_emma: '英式女声',
  bm_george: '英式男声',
}
export const levels: Record<Level, string> = {
  easy: '初级',
  normal: '中级',
  challenge: '进阶',
}
export const speeds = [0.7, 0.85, 1, 1.15, 1.3]
export const speedLabel = (speed: number) => (speed === 1 ? '1.0' : String(speed)) + '×'

export type Cue = { en: string; zh: string; hint: string; hintZh: string }
export type Goal = { title: string; guide: string; check?: string }
export type Scene = {
  id: string
  title: string
  role: string
  goals: Goal[]
  setting: string
  opening: Cue
  alternate: Pick<Cue, 'hint' | 'hintZh'>
  art?: string
  learner?: string
}
export type CustomScene = Scene & { art: string; learner: string }
export type Plan = Omit<CustomScene, 'id' | 'opening' | 'alternate'>
export type Reply = Cue & { better: string; note: string; completed: number[] }
export type Turn = {
  id: string
  at: number
  human: string
  seconds: number
  answer: Reply
  pronunciation?: ScoreSummary
  // Keep manual checks separate when an in-flight reply gets its final feedback.
  goalChanges?: Partial<Record<number, boolean>>
}
export type Session = {
  id: string
  scene: string
  custom?: CustomScene
  started: number
  level: Level
  turns: Turn[]
}
export type Recording = { pcm: Int16Array<ArrayBuffer>; text: string; seconds: number }

export function startSession(scene: string, level: Level, custom?: CustomScene): Session {
  return { id: crypto.randomUUID(), scene, custom, level, started: Date.now(), turns: [] }
}

// End hands-free listening after a goodbye, but keep the conversation available.
export function isFarewell(line: string) {
  return /\b(?:good[ -]?bye|bye(?:[ -]bye)?|see (?:you|ya)(?: later| soon| tomorrow| next time)?|that(?:'s| is) all for today)[.!?,\s]*$/i.test(
    line.trim().replaceAll('’', "'"),
  )
}

export function turnsForContext(session: Session, redo: boolean) {
  return (redo ? session.turns.slice(0, -1) : session.turns).slice(-12).map((t) => ({
    human: t.human,
    reply: t.answer.en,
  }))
}

export function completedGoals(turns: Turn[]) {
  const done = new Set<number>()
  for (const turn of turns) {
    for (const id of [1, 2, 3]) {
      const marked = turn.goalChanges?.[id]
      if (marked === false) done.delete(id)
      else if (marked || turn.answer.completed.includes(id)) done.add(id)
    }
  }
  return done
}

export function toggleGoal(turns: Turn[], id: number): Turn[] {
  const turn = turns.at(-1)
  if (!turn || ![1, 2, 3].includes(id)) return turns
  const goalChanges = { ...turn.goalChanges, [id]: !completedGoals(turns).has(id) }
  return [...turns.slice(0, -1), { ...turn, goalChanges }]
}

export function speakingTime(turns: Turn[]) {
  return turns.reduce((sum, turn) => sum + turn.seconds, 0)
}

export function todaySeconds(sessions: Session[], now = new Date()) {
  const date = now.toDateString()
  return sessions.reduce(
    (sum, session) => sum + speakingTime(session.turns.filter((t) => new Date(t.at).toDateString() === date)),
    0,
  )
}

export function timeLabel(seconds: number) {
  const total = Math.round(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return (m ? m + ' 分 ' : '') + (s || !m ? s + ' 秒' : '')
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem('speakroom.v1.' + key)
    return item ? (JSON.parse(item) as T) : fallback
  } catch {
    return fallback
  }
}

export function writeStored(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem('speakroom.v1.' + key)
    else localStorage.setItem('speakroom.v1.' + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

// Compare word order only. This is a transcript comparison, not a pronunciation score.
export function compareWords(expected: string, spoken: string) {
  const words = (s: string) => s.trim().split(/\s+/).filter(Boolean)
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const reference = words(expected)
  const heard = words(spoken)
  const a = reference.map(normalize)
  const b = heard.map(normalize)
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      table[i][j] =
        a[i - 1] === b[j - 1] ? table[i - 1][j - 1] + 1 : Math.max(table[i - 1][j], table[i][j - 1])
    }
  }
  const matched = new Set<number>()
  for (let i = a.length, j = b.length; i > 0 && j > 0;) {
    if (a[i - 1] === b[j - 1]) {
      matched.add(--i)
      j--
    } else if (table[i - 1][j] >= table[i][j - 1]) i--
    else j--
  }
  return {
    exact: matched.size === a.length && a.length === b.length,
    words: reference.map((word, i) => ({ word, matched: matched.has(i) })),
  }
}
