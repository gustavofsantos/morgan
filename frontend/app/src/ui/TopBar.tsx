import type { ReactNode } from 'react'
import { createContext, use } from 'react'
import { createPortal } from 'react-dom'

import { SearchIcon, SidebarIcon } from './icons'

/** Where a board's own buttons go: the right end of the top bar. Null where there is no bar, as in a story of one board. */
export const ActionsSlot = createContext<HTMLElement | null>(null)

/** A board's own buttons (zoom, + Note, the filter, + Card): in the top bar, or floating where there is no bar. */
export function BarActions({ children }: { children: ReactNode }) {
  const slot = use(ActionsSlot)
  if (slot == null) return <div className="float pill actions">{children}</div>
  return createPortal(children, slot)
}

interface Props {
  sidebar: boolean
  onShowSidebar: () => void
  onFind: () => void
  /** The title, its tags and dots. */
  children: ReactNode
  /** The buttons at the right end. */
  right?: ReactNode
}

/** The bar over the main area (design V3): the title on the left, the screen's buttons on the right. With the menu hidden it also opens the menu and ⌘K. */
export function TopBar({ sidebar, onShowSidebar, onFind, children, right }: Props) {
  return (
    <header className={sidebar ? 'topbar' : 'topbar wide'}>
      {sidebar ? null : (
        <>
          <button type="button" className="icon-button" aria-label="Show or hide the menu" onClick={onShowSidebar}><SidebarIcon /></button>
          <button type="button" className="icon-button" aria-label="Find or run" title="Find or run (⌘K)" onClick={onFind}><SearchIcon /></button>
        </>
      )}
      {children}
      <span className="grow" />
      {right}
    </header>
  )
}
