import { BOARD_TARGET, menuItems, type MenuAction, type MenuTarget } from './contextMenuMachine'

const MENU_W = 220
const ROW_H = 32

/**
 * The menu for one node. A full-screen backdrop catches an outside press (so no effect is
 * needed to listen for one); Escape and the arrow keys are handled on the menu itself.
 */
export function ContextMenu({ x, y, target, onChoose, onClose }: {
  x: number
  y: number
  target: MenuTarget
  onChoose: (action: MenuAction) => void
  onClose: () => void
}) {
  const items = menuItems(target)
  // Keep it on screen: slide it back from the right and bottom edges.
  const height = items.length * ROW_H + 12
  const left = Math.max(8, Math.min(x, window.innerWidth - MENU_W - 8))
  const top = Math.max(8, Math.min(y, window.innerHeight - height - 8))
  return (
    <div
      className="context-menu__backdrop"
      data-board-chrome
      onPointerDown={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        role="menu"
        tabIndex={-1}
        aria-label={target.kind === BOARD_TARGET ? 'Board actions' : 'Node actions'}
        className="context-menu"
        style={{ left, top, width: MENU_W }}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
            return
          }
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
          if (!step) return
          event.preventDefault()
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
          const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
          buttons[(at + step + buttons.length) % buttons.length]?.focus()
        }}
      >
        {items.map((item, index) => (
          <button
            key={item.action}
            type="button"
            role="menuitem"
            className="context-menu__item"
            data-danger={item.danger || undefined}
            autoFocus={index === 0}
            onClick={() => onChoose(item.action)}
          >
            <span>{item.label}</span>
            {item.hint && <kbd>{item.hint}</kbd>}
          </button>
        ))}
      </div>
    </div>
  )
}
