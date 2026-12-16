import { Menu } from '@base-ui/react/menu'
import { useState } from 'react'

import { LinkIcon } from './icons'

/**
 * The menu a right-click opens on a note of the whiteboard or a card of the taskboard. Anywhere else, and in
 * a note being written, the system's own menu shows.
 */

/** The address of the note or card under a right-click; none on a field being written. */
export function addressAt(target: EventTarget | null): string | null {
  const element = target as Element | null
  if (element?.closest == null || element.closest('textarea, input, [contenteditable="true"]') != null) return null
  const holder = element.closest('[data-note], .task-wrap[data-card]')
  const id = holder?.getAttribute('data-note') ?? holder?.getAttribute('data-card')
  return id == null ? null : `morgan://note/${id}`
}

interface Open { address: string; x: number; y: number }

/** The point the menu opens at, as Base UI takes an anchor. */
const pointAt = ({ x, y }: Open) => ({
  getBoundingClientRect: () => ({ x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0, toJSON: () => ({}) }),
})

function NoteMenu({ open, onClose, onCopy }: { open: Open | null; onClose: () => void; onCopy: (address: string) => void }) {
  return (
    <Menu.Root open={open != null} onOpenChange={(next) => { if (!next) onClose() }}>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" anchor={open == null ? null : pointAt(open)} side="bottom" align="start" sideOffset={4}>
          <Menu.Popup className="select-popup" aria-label="Nota">
            <Menu.Item className="select-item" onClick={() => { if (open != null) onCopy(open.address) }}>
              <LinkIcon />Copiar endereço
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** The board's right-click handler and the menu it opens; without `onCopy` the system's menu stays. */
export function useNoteMenu(onCopy: ((address: string) => void) | undefined) {
  const [open, setOpen] = useState<Open | null>(null)
  const onContextMenu = (event: React.MouseEvent) => {
    const address = onCopy == null ? null : addressAt(event.target)
    if (address == null) return
    event.preventDefault()
    setOpen({ address, x: event.clientX, y: event.clientY })
  }
  const menu = onCopy == null ? null : <NoteMenu open={open} onClose={() => setOpen(null)} onCopy={onCopy} />
  return { onContextMenu, menu }
}
