import { useCallback, useEffect, useRef, useState } from 'react'
import scenes from '../scenes.json'
import * as api from './api.ts'
import { external, type Services } from './providers.ts'
import {
  defaultSettings,
  isFarewell,
  readStored,
  startSession,
  toggleGoal,
  writeStored,
  type Scene,
  type CustomScene,
  type Cue,
  type Recording,
  type Session,
  type Settings,
  type Turn,
} from './practice.ts'
import { microphoneMessage, Player, Recorder } from './sound.ts'
import { scoreSummary } from './pronunciation.ts'

type Phase = 'idle' | 'request' | 'record' | 'listen' | 'think'
type Book = { current: Session; history: Session[]; settings: Settings; library: CustomScene[] }
type Problem = { message: string; retry?: Recording; outdated?: boolean }
const errorText = (e: unknown) => (e instanceof Error ? e.message : '暂时没有回应，请重试。')

function initialBook(): Book {
  const fallback = {
    settings: defaultSettings,
    library: [],
    history: [],
    current: startSession('cafe', defaultSettings.level),
  }
  const stored = readStored<Book>('book', fallback)
  if (
    !stored?.current ||
    !Array.isArray(stored.current.turns) ||
    !Array.isArray(stored.history) ||
    (!stored.current.custom && !scenes.some((s) => s.id === stored.current.scene))
  )
    return fallback
  return {
    ...stored,
    library: Array.isArray(stored.library) ? stored.library : [],
    settings: { ...defaultSettings, ...stored.settings },
  }
}

export function usePractice() {
  const [book, setBook] = useState(initialBook)
  const [storageError, setStorageError] = useState(false)
  const { current, history, settings, library } = book
  const [services, applyServices] = useState<Services>()
  const needsCredentials = services?.missing.some((k) => k === 'chat' || k === 'listen')
  const setServices = useCallback((profile: Services) => {
    player.current.clearCache()
    setProblem(undefined)
    api.selectServices(profile)
    applyServices(profile)
  }, [])
  useEffect(() => {
    let active = true
    void api
      .getServices()
      .then((data) => {
        if (active) setServices(data)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [setServices])
  const scene: Scene = current.custom ?? scenes.find((s) => s.id === current.scene)!
  const [phase, setPhase] = useState<Phase>('idle')
  const [problem, setProblem] = useState<Problem>()
  const reloadServices = useCallback(async () => {
    try {
      const next = await api.getServices()
      setServices(next)
      setProblem(undefined)
      return next
    } catch {
      throw new Error('无法连接本机服务，请重试。')
    }
  }, [setServices])
  const [health, setHealth] = useState<api.Health>()
  const wantsTeacher = !external(services, 'chat') || !external(services, 'listen')
  const wantsVoice = !external(services, 'speak')
  const localStatus = {
    teacher: wantsTeacher ? health?.teacher : 'ready',
    voice: wantsVoice ? health?.voice : 'ready',
  } as const
  const [sound, setSound] = useState('')
  const [audible, setAudible] = useState(false)
  const [autoResponding, setAutoResponding] = useState(false)
  const [redo, setRedo] = useState(false)
  const [draft, setDraft] = useState('')
  const [updating, setUpdating] = useState('')
  const continuous = useRef(settings.continuous)
  const [meter, setMeter] = useState({ volume: 0, seconds: 0 })
  const player = useRef(new Player())
  const playerKey = useRef('')
  const playerVersion = useRef(0)
  const recorder = useRef<Recorder | null>(null)
  const job = useRef<AbortController | null>(null)
  const recordings = useRef(new Map<string, Int16Array<ArrayBuffer>>())
  const nextMic = useRef<number | undefined>(undefined)
  const beginRef = useRef<() => void>(() => undefined)
  const prior = current.turns.at(redo ? -2 : -1)
  const cue: Cue = prior?.answer ?? scene.opening
  const busy = phase !== 'idle'
  const capturing = phase === 'request' || phase === 'record'

  useEffect(() => setStorageError(!writeStored('book', book)), [book])

  useEffect(() => {
    let stopped = false
    let timer: number
    async function poll() {
      const data = await api.health().catch(() => ({ voice: 'error', teacher: 'error' }) as const)
      if (stopped) return
      setHealth(data)
      if (data.voice !== 'ready' || data.teacher !== 'ready') timer = window.setTimeout(poll, 2500)
    }
    void poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [services?.version])

  const stopSound = useCallback(() => {
    window.clearTimeout(nextMic.current)
    ++playerVersion.current
    playerKey.current = ''
    player.current.stop()
    setSound('')
    setAudible(false)
    setAutoResponding(false)
  }, [])

  const cancel = useCallback(() => {
    stopSound()
    recorder.current?.close()
    recorder.current = null
    job.current?.abort()
    job.current = null
    setDraft('')
    setPhase('idle')
    setProblem(undefined)
  }, [stopSound])

  useEffect(() => {
    const hidden = () => {
      if (!document.hidden) return
      stopSound()
      if (recorder.current) {
        cancel()
        setProblem({ message: '离开页面时已关闭麦克风。' })
      }
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      cancel()
    }
  }, [cancel, stopSound])

  async function play(key: string, content: string | Int16Array | ArrayBuffer, options = settings) {
    const toggleOff = playerKey.current === key
    stopSound()
    if (toggleOff || recorder.current || document.hidden) return false
    const version = playerVersion.current
    playerKey.current = key
    setSound(key)
    try {
      return await player.current.play(content, options, () => {
        if (version === playerVersion.current) setAudible(true)
      })
    } catch (error) {
      if (version === playerVersion.current)
        setProblem({ message: errorText(error), outdated: error instanceof api.SettingsChanged })
      return false
    } finally {
      if (version === playerVersion.current) {
        setSound('')
        playerKey.current = ''
        setAudible(false)
      }
    }
  }

  function change(values: Partial<Settings>) {
    if (values.continuous !== undefined) {
      continuous.current = values.continuous
      if (!values.continuous) window.clearTimeout(nextMic.current)
    }
    setBook((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...values },
      current: { ...prev.current, level: values.level ?? prev.current.level },
    }))
  }

  function markGoal(id: number) {
    if (busy || redo) return
    setBook((prev) => ({
      ...prev,
      current: { ...prev.current, turns: toggleGoal(prev.current.turns, id) },
    }))
  }

  // An English line is already a usable turn. A new recording can start while
  // the first turn's translation and coaching are still being computed.
  function updateTurn(
    sessionId: string,
    turnId: string,
    changes: Partial<Pick<Turn, 'answer' | 'pronunciation'>>,
  ) {
    const patch = (session: Session) =>
      session.id === sessionId
        ? {
            ...session,
            turns: session.turns.map((t) => (t.id === turnId ? { ...t, ...changes } : t)),
          }
        : session
    setBook((prev) => ({ ...prev, current: patch(prev.current), history: prev.history.map(patch) }))
  }

  // A retry can fill in a missing score. A manual reference is for practice
  // only, and must never change the conversation or its score.
  const scoreTurn = useCallback(async (id: string, pcm: Int16Array<ArrayBuffer>, text: string) => {
    const result = await api.assessTurn(pcm, text)
    const pronunciation = scoreSummary(result)
    if (pronunciation && recordings.current.get(id) === pcm) {
      setBook((prev) => {
        const turns = prev.current.turns
        const at = turns.findIndex((turn) => turn.id === id && turn.human === text && !turn.pronunciation)
        if (at < 0) return prev
        const next = turns.slice()
        next[at] = { ...turns[at], pronunciation }
        return { ...prev, current: { ...prev.current, turns: next } }
      })
    }
    return result
  }, [])

  function playAnswer(line: string, human: string) {
    const playing = play('milo', line)
    const allowNextTurn = !isFarewell(human)
    setAutoResponding(allowNextTurn)
    const version = playerVersion.current
    void playing.then((heard) => {
      if (version === playerVersion.current) setAutoResponding(false)
      if (
        allowNextTurn &&
        continuous.current &&
        heard &&
        version === playerVersion.current &&
        !document.hidden
      ) {
        nextMic.current = window.setTimeout(() => {
          if (continuous.current && version === playerVersion.current && !document.hidden) beginRef.current()
        }, 450)
      }
    })
  }

  async function submit(pcm: Int16Array<ArrayBuffer>, identified?: Recording, replace = redo) {
    stopSound()
    const controller = new AbortController()
    job.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(75000)])
    setProblem(undefined)
    setPhase('listen')
    const turnId = crypto.randomUUID()
    let recording = identified
    let published = false
    try {
      recording ??= { pcm, ...(await api.listen(pcm, signal)) }
      signal.throwIfAborted()
      const { text, seconds } = recording
      setDraft(text)
      setPhase('think')
      const answer = await api.coach(
        current,
        text,
        replace,
        signal,
        (en, completed) => {
          signal.throwIfAborted()
          const first = { en, zh: '', hint: '', hintZh: '', better: '', note: '', completed }
          const turn: Turn = { id: turnId, at: Date.now(), human: text, seconds, answer: first }
          if (replace && current.turns.length) recordings.current.delete(current.turns.at(-1)!.id)
          recordings.current.set(turn.id, pcm)
          if (recordings.current.size > 24) recordings.current.delete(recordings.current.keys().next().value!)
          setBook((prev) => {
            const turns = replace ? prev.current.turns.slice(0, -1) : prev.current.turns
            return {
              ...prev,
              current: {
                ...prev.current,
                started: prev.current.turns.length ? prev.current.started : turn.at,
                turns: [...turns, turn],
              },
            }
          })
          published = true
          job.current = null
          setUpdating(turnId)
          setDraft('')
          setRedo(false)
          setPhase('idle')
          playAnswer(en, text)
          // Score failures must not interrupt the reply. Opening the detail
          // view retries locally and shows errors alongside the recording.
          void scoreTurn(turn.id, pcm, turn.human).catch(() => {})
        },
        (cue) => updateTurn(current.id, turnId, { answer: cue }),
      )
      updateTurn(current.id, turnId, { answer })
    } catch (error) {
      if (controller.signal.aborted) return
      if (published) {
        // Leave the accepted turn usable if just the extra feedback failed.
        return
      }
      stopSound()
      setPhase('idle')
      setDraft('')
      setProblem({
        message: signal.aborted ? '等待超时，请重试。' : errorText(error),
        retry: error instanceof api.SettingsChanged ? undefined : recording,
        outdated: error instanceof api.SettingsChanged,
      })
    } finally {
      if (job.current === controller) job.current = null
      setUpdating((id) => (id === turnId ? '' : id))
    }
  }

  function begin() {
    if (busy || needsCredentials || document.hidden) return
    cancel()
    setPhase('request')
    setMeter({ volume: 0, seconds: 0 })
    let last = -1
    const mic = new Recorder({
      level(volume, seconds) {
        if (seconds - last > 0.055) {
          setMeter({ volume, seconds })
          last = seconds
        }
      },
      finish(samples) {
        if (recorder.current !== mic) return
        recorder.current = null
        void submit(samples)
      },
      failure(message) {
        if (recorder.current !== mic) return
        recorder.current = null
        setPhase('idle')
        setProblem({ message })
      },
    })
    recorder.current = mic
    void mic
      .start(settings.silence)
      .then(() => {
        if (recorder.current === mic) setPhase('record')
      })
      .catch((error) => mic.fail(microphoneMessage(error)))
  }
  useEffect(() => {
    beginRef.current = begin
  })

  function toggleMic() {
    if (phase === 'record') recorder.current?.finish()
    else if (busy) cancel()
    else begin()
  }

  function repeat() {
    cancel()
    if (redo) {
      setRedo(false)
      return
    }
    if (!current.turns.length) return
    setRedo(true)
    const previous = current.turns.at(-2)?.answer ?? scene.opening
    void play('milo', previous.en)
  }

  function rememberScene(scene: CustomScene) {
    setBook((prev) => ({
      ...prev,
      library: [scene, ...prev.library.filter((item) => item.id !== scene.id)].slice(0, 50),
    }))
  }
  function removeScene(id: string) {
    setBook((prev) => ({ ...prev, library: prev.library.filter((item) => item.id !== id) }))
  }

  function newSession(sceneId: string, level = settings.level, custom?: CustomScene) {
    cancel()
    setRedo(false)
    recordings.current.clear()
    player.current.clearCache()
    setBook((prev) => ({
      ...prev,
      current: startSession(
        sceneId,
        level,
        custom ?? (sceneId === prev.current.scene ? prev.current.custom : undefined),
      ),
      settings: { ...prev.settings, level },
      history: prev.current.turns.length ? [prev.current, ...prev.history].slice(0, 50) : prev.history,
    }))
  }

  function removeSession(id: string) {
    player.current.clearCache()
    if (id === current.id) {
      cancel()
      recordings.current.clear()
      setRedo(false)
      setBook((prev) => ({ ...prev, current: startSession(current.scene, settings.level, current.custom) }))
    } else {
      setBook((prev) => ({ ...prev, history: prev.history.filter((item) => item.id !== id) }))
    }
  }

  return {
    current,
    history,
    settings,
    scene,
    library,
    rememberScene,
    removeScene,
    services,
    needsCredentials,
    setServices,
    phase,
    problem,
    setProblem,
    health: localStatus,
    storageError,
    reloadServices,
    sound,
    audible,
    autoResponding,
    redo,
    draft,
    meter,
    cue,
    busy,
    capturing,
    recordings: recordings.current,
    scoreTurn,
    refining: updating === prior?.id,
    player: player.current,
    play,
    stopSound,
    cancel,
    change,
    markGoal,
    repeat,
    newSession,
    removeSession,
    toggleMic,
    accept: (recording: Recording, replace: boolean) => {
      setRedo(replace)
      void submit(recording.pcm, recording, replace)
    },
    retry: () => {
      if (problem?.retry) void submit(problem.retry.pcm, problem.retry)
    },
  }
}
export type Practice = ReturnType<typeof usePractice>
