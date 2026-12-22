import { onScreen } from './diagram-state'
import type { Camera, Point, Size } from './types'

export interface Option { id: string; label: string; on: boolean }

interface Props {
  title: string
  hint: string
  /** A line under the title when there is nothing to offer. */
  empty: string
  options: Option[]
  /** Where the panel's corner sits, on the wall. */
  at: Point
  camera: Camera
  viewport: Size
  cancel: string
  onPick: (id: string) => void
  onCancel: () => void
}

/** The panel's width, and the space it keeps from the viewport's edges. */
const PANEL_W = 290
const MARGIN = 16

/**
 * Beside the point, kept in the viewport: across, it stays between the edges; down, it opens below the point,
 * or above it (growing up from the point) when the point is in the lower half, so a list low on the wall shows.
 */
function panelPlace(at: Point, camera: Camera, viewport: Size): React.CSSProperties {
  const { left, top } = onScreen(at, camera)
  const x = Math.max(MARGIN, Math.min(left, viewport.w - PANEL_W - MARGIN))
  if (top <= viewport.h / 2) return { left: x, top }
  return { left: x, bottom: viewport.h - top }
}

/** A floating list the person picks from: a type for a member, a target or a connection type. Keys: arrows, Enter, Esc. */
export function ChoicePanel({ title, hint, empty, options, at, camera, viewport, cancel, onPick, onCancel }: Props) {
  const style = panelPlace(at, camera, viewport)
  return (
    <div className="float choice-panel" role="dialog" aria-label={title} style={style}>
      <p className="choice-title">{title}</p>
      {options.length === 0 ? <p className="choice-empty">{empty}</p> : null}
      <ul className="choice-list">
        {options.map((option) => (
          <li key={option.id}>
            <button type="button" className={option.on ? 'choice on' : 'choice'} aria-current={option.on ? 'true' : undefined}
              onClick={() => onPick(option.id)}>{option.label}</button>
          </li>
        ))}
      </ul>
      <div className="choice-foot">
        <span>{hint}</span>
        <button type="button" className="choice-cancel" onClick={onCancel}>{cancel}</button>
      </div>
    </div>
  )
}
