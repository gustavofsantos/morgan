import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, SyntheticEvent, WheelEvent } from 'react'
import { createPortal } from 'react-dom'

import type { Picture } from './blocks'

const SCALES = { min: 0.25, max: 4 }

/** The next zoom after one notch of the wheel. */
export const zoomed = (scale: number, deltaY: number) =>
  Math.min(SCALES.max, Math.max(SCALES.min, Math.round(scale * (deltaY < 0 ? 1.1 : 1 / 1.1) * 100) / 100))

/** Events stay in the panel: the board under it must not pan, select or take the keys. */
const keep = (event: SyntheticEvent) => event.stopPropagation()

interface Props { picture: Picture; heading: { title: string; kind: string }; onClose: () => void }

/** Ampliar: the diagram at its real size over the app. Drag moves it, ⌘ + wheel zooms, Esc closes. */
export function Zoom({ picture, heading, onClose }: Props) {
  const [scale, setScale] = useState(1)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const onKeyDown = (event: KeyboardEvent) => {
    keep(event)
    if (event.key === 'Escape') onClose()
  }
  const onWheel = (event: WheelEvent) => {
    keep(event)
    if (event.metaKey || event.ctrlKey) setScale((now) => zoomed(now, event.deltaY))
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current == null) return
    event.currentTarget.scrollBy(drag.current.x - event.clientX, drag.current.y - event.clientY)
    drag.current = { x: event.clientX, y: event.clientY }
  }
  return createPortal(
    <div className="md-zoom-layer" role="presentation" onPointerDown={keep} onClick={keep} onDoubleClick={keep} onKeyDown={onKeyDown} onWheel={onWheel}>
      <button type="button" className="scrim md-zoom-scrim" aria-label="Fechar o diagrama" onClick={onClose} />
      <div className="md-zoom" role="dialog" aria-label={`Diagrama ampliado: ${heading.title}`}>
        <header className="md-zoom-head">
          <b>{heading.title}</b>
          <span>Mermaid · {heading.kind}</span>
          <span className="md-zoom-scale">{Math.round(scale * 100)}%</span>
          <button type="button" autoFocus onClick={onClose}>Fechar</button>
        </header>
        <div className="md-zoom-body" role="presentation"
          onPointerDown={(event) => { drag.current = { x: event.clientX, y: event.clientY } }}
          onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null }} onPointerLeave={() => { drag.current = null }}>
          <img src={picture.src} alt={`Diagrama: ${heading.kind}`} draggable={false}
            style={{ width: picture.width * scale, height: picture.height * scale }} />
        </div>
        <footer className="md-zoom-foot">Arraste para mover · ⌘ + roda para zoom · Esc fecha</footer>
      </div>
    </div>,
    document.body,
  )
}
