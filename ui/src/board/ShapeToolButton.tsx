// The Shape tool's toolbar control (#155): a button that shows the last-used type and starts the tool,
// and a small arrow that opens a picker of every type (shapes.ts). Choosing a type starts the tool with
// it. The picker is local UI state; Escape or focus leaving closes it.
import { useSelector } from '@xstate/react'
import { useState } from 'react'
import type { ActorRefFrom } from 'xstate'
import { CaretDownIcon } from '../icons'
import { ShapeGlyph } from './ShapeGlyph'
import { SHAPES, shapeSpec } from './shapes'
import type { viewportMachine } from './viewport'

export function ShapeToolButton({ actor }: { actor: ActorRefFrom<typeof viewportMachine> }) {
  const active = useSelector(actor, (state) => state.context.tool === 'shape')
  const shape = useSelector(actor, (state) => state.context.shape)
  const [open, setOpen] = useState(false)
  const choose = (name: string) => {
    actor.send({ type: 'SELECT_SHAPE', shape: name })
    setOpen(false)
  }
  return (
    <div
      role="group"
      aria-label="Shape tool"
      className="toolbar__shape"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
      }}
    >
      <button type="button" className="toolbar__button" aria-label="Shape" aria-pressed={active} title={`${shapeSpec(shape).label} (R)`} onClick={() => choose(shape)}>
        <ShapeGlyph shape={shape} size={20} />
      </button>
      <button type="button" className="toolbar__more" aria-label="Choose shape" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <CaretDownIcon size={10} />
      </button>
      {open && (
        <div role="menu" aria-label="Shapes" className="toolbar__shapes">
          {SHAPES.map((spec) => (
            <button key={spec.name} type="button" role="menuitemradio" aria-checked={spec.name === shape} className="toolbar__shape-item" onClick={() => choose(spec.name)}>
              <ShapeGlyph shape={spec.name} size={18} />
              {spec.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
