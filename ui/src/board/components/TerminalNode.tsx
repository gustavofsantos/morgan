// A terminal (#182, #184): its node on the board, and the live view of the core's PTY in it. The
// view is xterm.js, lazy-loaded behind a machine (terminal/viewMachine.ts), in the DOM overlay. The
// process keeps running when this unmounts (below 50% zoom, off screen); it only detaches.
//
// Zoom: the node sits in the board's scaled world, and xterm.js breaks under CSS `scale()`, so the
// screen is laid out at `zoom ×` the node's size and scaled back by `1 / zoom`: xterm.js sees an
// unscaled page with `fontSize = base × zoom`, and the grid, so the PTY, never changes with zoom.
import { useSelector, useActorRef } from '@xstate/react'
import { useCallback, useContext, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'
import { CornersOutIcon, TerminalIcon } from '../../icons'
import { TerminalCoreContext } from '../../terminal/core'
import { SurfaceContext } from '../../terminal/SurfaceContext'
import { TerminalStatus } from '../../terminal/TerminalStatus'
import { effectiveScale, terminalViewMachine } from '../../terminal/viewMachine'
import { ZoomContext } from '../../terminal/zoom'
import type { ComponentViewProps } from './viewProps'

/** The screen counter-scaled to cancel the world's zoom (see above). */
const screenStyle = (scale: number): CSSProperties => ({ '--terminal-zoom': scale }) as CSSProperties

export function TerminalNode({ node, selected, editing, selection, style }: ComponentViewProps) {
  const core = useContext(TerminalCoreContext)
  const zoom = useContext(ZoomContext)
  const loadSurface = useContext(SurfaceContext)
  const article = useRef<HTMLElement>(null)
  const actor = useActorRef(terminalViewMachine, {
    input: { id: node.contentId, core, zoom, loadSurface, onLeave: () => selection.send({ type: 'FINISH_EDIT' }) },
  })
  const title = useSelector(actor, (state) => state.context.title)
  const folder = useSelector(actor, (state) => state.context.info?.folder ?? '')
  const bells = useSelector(actor, (state) => state.context.bells)
  const scale = useSelector(actor, (state) => effectiveScale(state.context))
  const busy = useSelector(actor, (state) => !state.matches('attached') && !state.matches('ended'))
  const ended = useSelector(actor, (state) => state.matches('ended'))
  // A ref callback runs again when its dependencies change, so the machine hears about the node's
  // size (which changes once per resize gesture, on release) and whether it is entered, with no effect.
  const place = useCallback((element: HTMLDivElement | null) => {
    if (element) actor.send({ type: 'PROPS', element, box: { w: node.w, h: node.h }, entered: editing })
  }, [actor, node.w, node.h, editing])
  const watchFullscreen = useCallback((element: HTMLElement | null) => {
    if (!element) return undefined
    const changed = () => {
      const on = document.fullscreenElement === element
      actor.send({ type: 'FULLSCREEN', on, box: on ? { w: element.clientWidth, h: element.clientHeight } : { w: node.w, h: node.h } })
    }
    element.addEventListener('fullscreenchange', changed)
    return () => element.removeEventListener('fullscreenchange', changed)
  }, [actor, node.w, node.h])
  const setRefs = useCallback((element: HTMLElement | null) => {
    article.current = element
    return watchFullscreen(element)
  }, [watchFullscreen])
  const enter = (event: PointerEvent) => {
    // Entering is not a press on the board: it must not select, drag or clear anything.
    event.stopPropagation()
    if (!editing) selection.send({ type: 'EDIT_POSTIT', id: node.id })
  }
  const swallowKeys = (event: KeyboardEvent) => {
    // While it is entered every key belongs to the program, Esc included: no board shortcut hears it.
    if (editing) event.nativeEvent.stopPropagation()
  }
  const keepWheel = (event: WheelEvent) => {
    // An entered terminal scrolls its own scrollback: the board does not zoom or pan under it.
    if (editing) event.stopPropagation()
  }
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void article.current?.requestFullscreen?.()
  }
  return (
    <article
      ref={setRefs}
      className="node node--terminal"
      style={style}
      data-node-id={node.id}
      data-mode={node.mode}
      data-selected={selected || undefined}
      data-entered={editing || undefined}
      data-busy={busy || undefined}
      data-ended={ended || undefined}
      aria-label="Terminal"
      onKeyDown={swallowKeys}
      onWheel={keepWheel}
    >
      <header className="node__terminal-header">
        <TerminalIcon size={14} />
        <span className="node__terminal-title">{title || 'Terminal'}</span>
        <span className="node__terminal-folder">{folder}</span>
        <button type="button" className="node__terminal-action" aria-label="Full screen" title="Full screen" onPointerDown={(event) => event.stopPropagation()} onClick={toggleFullscreen}>
          <CornersOutIcon size={14} />
        </button>
      </header>
      <div className="node__terminal-screen" data-board-chrome={editing || undefined} onPointerDown={enter}>
        <div className="node__terminal-surface" style={screenStyle(scale)} ref={place} />
      </div>
      <TerminalStatus actor={actor} />
      {bells > 0 && <span key={bells} className="node__terminal-bell" aria-hidden />}
    </article>
  )
}
