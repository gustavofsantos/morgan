import { Fragment } from 'react'
import { useSelector } from '@xstate/react'
import type { ActorRefFrom } from 'xstate'
import { ChecklistIcon, CommentIcon, CursorIcon, FileIcon, HandIcon, LinkIcon, NoteIcon, SphereIcon, TerminalIcon, TextIcon } from '../icons'
import { ShapeToolButton } from './ShapeToolButton'
import type { Tool, viewportMachine } from './viewport'

type ViewportActor = ActorRefFrom<typeof viewportMachine>

const TOOLS: { tool: Tool; label: string; key?: string; icon: React.ReactNode }[] = [
  { tool: 'pointer', label: 'Pointer', key: 'V', icon: <CursorIcon size={18} /> },
  { tool: 'hand', label: 'Hand, navigate only', key: 'H', icon: <HandIcon size={18} /> },
  { tool: 'doc', label: 'Document', key: 'D', icon: <FileIcon size={18} /> },
  { tool: 'connection', label: 'Connection', key: 'C', icon: <LinkIcon size={18} /> },
  { tool: 'postit', label: 'Post-it', key: 'N', icon: <NoteIcon size={18} /> },
  { tool: 'todo', label: 'Todo list', key: 'L', icon: <ChecklistIcon size={18} /> },
  { tool: 'text', label: 'Text', key: 'T', icon: <TextIcon size={18} /> },
  { tool: 'session', label: 'Agent session', key: 'S', icon: <SphereIcon size={18} /> },
  { tool: 'terminal', label: 'Terminal', icon: <TerminalIcon size={18} /> },
  { tool: 'comment', label: 'Comment', key: 'M', icon: <CommentIcon size={18} /> },
]

export function Toolbar({ actor, selectComment }: { actor: ViewportActor; selectComment: (() => void) | undefined }) {
  const active = useSelector(actor, (s) => s.context.tool)
  return (
    <div role="toolbar" aria-label="Canvas tools" className="toolbar" data-board-chrome>
      {TOOLS.map(({ tool, label, key, icon }) => (
        <Fragment key={tool}>
          {tool === 'doc' && <span className="toolbar__divider" role="separator" />}
          <button
            type="button"
            className="toolbar__button"
            aria-label={label}
            aria-pressed={active === tool}
            title={key ? `${label.split(',')[0]} (${key})` : label}
            onClick={() => tool === 'comment' && selectComment ? selectComment() : actor.send({ type: 'SELECT_TOOL', tool })}
          >
            {icon}
          </button>
          {tool === 'text' && <ShapeToolButton actor={actor} />}
        </Fragment>
      ))}
    </div>
  )
}

export function ZoomLabel({ actor }: { actor: ViewportActor }) {
  const percent = useSelector(actor, (s) => Math.round(s.context.view.scale * 100))
  return (
    <output
      className="board__chip board__zoom"
      aria-label="Zoom"
      title="Double-click to reset to 100%"
      data-board-chrome
      onDoubleClick={(event) => {
        // Reset around the middle of the board, so what is in the centre stays there.
        const board = event.currentTarget.closest('.board')
        actor.send({ type: 'RESET_ZOOM', px: (board?.clientWidth ?? 0) / 2, py: (board?.clientHeight ?? 0) / 2 })
      }}
    >
      {percent}%
    </output>
  )
}
