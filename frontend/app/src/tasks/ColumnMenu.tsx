import { Menu } from '@base-ui/react/menu'
import type { Column } from '@morgan/protocol'

import { NOTE_COLORS } from '../board/colors'
import { CaretLeftIcon, CaretRightIcon, CollapseIcon, MoreIcon, PencilIcon, TrashIcon } from '../ui/icons'
import { REQUIRED } from './columns'
import type { TaskboardEvent } from './types'

interface Props {
  column: Column
  /** Where it stands among the columns, to know whether it can move left or right. */
  at: { index: number; count: number }
  send: (event: TaskboardEvent) => void
}

/** A column's menu: rename, colour, fold, a card limit, move, and delete for any column but Maybe and Done. */
export function ColumnMenu({ column, at, send }: Props) {
  const required = REQUIRED.has(column.id)
  return (
    <Menu.Root>
      <Menu.Trigger className="icon-button small" aria-label={`${column.name} menu`}><MoreIcon /></Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" side="bottom" align="end" sideOffset={4}>
          <Menu.Popup className="select-popup column-menu" aria-label={`${column.name} menu`}>
            <Menu.Item className="select-item" onClick={() => send({ type: 'nameColumn', column: column.id })}>
              <PencilIcon />Rename<span className="k" aria-hidden="true">↵</span>
            </Menu.Item>
            <Menu.Group className="menu-colors">
              <Menu.GroupLabel className="capt">Color</Menu.GroupLabel>
              <Menu.Item className={column.color == null ? 'swatch none on' : 'swatch none'} aria-label="No color"
                onClick={() => send({ type: 'patchColumn', column: column.id, patch: { color: null } })} />
              {NOTE_COLORS.filter((color) => color.id !== 'graphite').map((color) => (
                <Menu.Item key={color.id} className={color.id === column.color ? 'swatch on' : 'swatch'} aria-label={color.name}
                  style={{ background: color.fill }}
                  onClick={() => send({ type: 'patchColumn', column: column.id, patch: { color: color.id } })} />
              ))}
            </Menu.Group>
            <Menu.Item className="select-item" onClick={() => send({ type: 'patchColumn', column: column.id, patch: { collapsed: true } })}>
              <CollapseIcon />Collapse
            </Menu.Item>
            <Menu.Item className="select-item" onClick={() => send({ type: 'limitColumn', column: column.id })}>
              <span className="icon-gap" />{column.limit == null ? 'Set a card limit…' : 'Change the card limit…'}
            </Menu.Item>
            <Menu.Item className="select-item" disabled={at.index === 0} onClick={() => send({ type: 'shiftColumn', column: column.id, by: -1 })}>
              <CaretLeftIcon />Move left<span className="k" aria-hidden="true">⌥←</span>
            </Menu.Item>
            <Menu.Item className="select-item" disabled={at.index === at.count - 1}
              onClick={() => send({ type: 'shiftColumn', column: column.id, by: 1 })}>
              <CaretRightIcon />Move right<span className="k" aria-hidden="true">⌥→</span>
            </Menu.Item>
            <Menu.Separator className="sep" />
            <Menu.Item className="select-item danger" disabled={required} onClick={() => send({ type: 'askRemoveColumn', column: column.id })}>
              <TrashIcon />Delete column
            </Menu.Item>
            {required ? (
              <p className="capt wide">
                {column.name} is required on every board. You can rename it, recolor it or move it, but not delete it.
              </p>
            ) : null}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
