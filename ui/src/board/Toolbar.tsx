import { useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import type { Tool, viewportMachine } from './viewport'

type ViewportActor = ActorRefFrom<typeof viewportMachine>

const TOOLS: { tool: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { tool: 'pointer', label: 'Pointer', key: 'V', icon: <path d="M5 3l14 8-6 2-3 6z" /> },
  {
    tool: 'hand',
    label: 'Hand, navigate only',
    key: 'H',
    icon: (
      <path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.8-2.4L3.5 15a1.5 1.5 0 0 1 2.3-1.9L8 15" />
    ),
  },
]

export function Toolbar({ actor }: { actor: ViewportActor }) {
  const active = useSelector(actor, (s) => s.context.tool)
  return (
    <div role="toolbar" aria-label="Canvas tools" className="toolbar" data-board-chrome>
      {TOOLS.map(({ tool, label, key, icon }) => (
        <button
          key={tool}
          type="button"
          className="toolbar__button"
          aria-label={label}
          aria-pressed={active === tool}
          title={`${label.split(',')[0]} (${key})`}
          onClick={() => actor.send({ type: 'SELECT_TOOL', tool })}
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            {icon}
          </svg>
        </button>
      ))}
    </div>
  )
}

export function ZoomLabel({ actor }: { actor: ViewportActor }) {
  const percent = useSelector(actor, (s) => Math.round(s.context.view.scale * 100))
  return (
    <output className="board__chip board__zoom" aria-label="Zoom" data-board-chrome>
      {percent}%
    </output>
  )
}
