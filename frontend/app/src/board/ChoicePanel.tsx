import type { Camera, Point } from './types'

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
  cancel: string
  onPick: (id: string) => void
  onCancel: () => void
}

/** Where a point of the wall is on screen: the corner of a panel that floats over it. */
export function onScreen(at: Point, camera: Camera): { left: number; top: number } {
  return { left: at.x * camera.zoom + camera.x, top: at.y * camera.zoom + camera.y }
}

/** A floating list the person picks from: a type for a member, a target or a connection type. Keys: arrows, Enter, Esc. */
export function ChoicePanel({ title, hint, empty, options, at, camera, cancel, onPick, onCancel }: Props) {
  const style = onScreen(at, camera)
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
