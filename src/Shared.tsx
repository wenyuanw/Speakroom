import type { ReactNode } from 'react'
import { Square, Volume2 } from 'lucide-react'
import scenes from '../scenes.json'
import type { Practice } from './usePractice.ts'

export function SceneArt({ scene, children }: { scene: string; children?: ReactNode }) {
  const extra = ['shop', 'restaurant', 'commute', 'office', 'campus', 'phone'].indexOf(scene)
  const i =
    extra >= 0
      ? extra
      : Math.max(
          0,
          scenes.findIndex((s) => s.id === scene),
        )
  return (
    <div className="scene-art">
      <div
        className={'scene-tile' + (extra >= 0 ? ' extra' : '')}
        aria-hidden="true"
        style={{
          backgroundPosition: (i % 2 ? '99.75%' : '0.25%') + ' ' + [0.3, 50, 99.7][Math.floor(i / 2)] + '%',
        }}
      />
      {children}
    </div>
  )
}

export function PlayButton({
  p,
  id,
  text,
  label,
}: {
  p: Practice
  id: string
  text: string | Int16Array
  label: string
}) {
  const playing = p.sound === id
  return (
    <button
      className={'play-btn ' + (playing ? 'playing' : '')}
      title={playing ? '停止播放' : label}
      aria-label={playing ? '停止播放' : label}
      disabled={p.busy}
      onClick={() => void p.play(id, text)}
    >
      {playing ? <Square size={14} fill="currentColor" /> : <Volume2 size={19} />}
    </button>
  )
}
