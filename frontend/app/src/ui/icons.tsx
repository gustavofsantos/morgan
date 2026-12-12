// The canvas's own 16 px line icons ("Morgan — nova interface"), drawn at stroke 1.4.

function Line({ children }: { children: React.ReactNode }) {
  return (
    <svg className="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

export const SidebarIcon = () => <Line><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M6 3v10" /></Line>
export const SearchIcon = () => <Line><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" /></Line>
export const HomeIcon = () => <Line><path d="M2.5 7.5 8 2.5l5.5 5V13.5h-11z" /></Line>
export const PlusIcon = () => <Line><path d="M8 3v10M3 8h10" /></Line>
export const SettingsIcon = () => <Line><circle cx="8" cy="8" r="2.3" /><circle cx="8" cy="8" r="6" /></Line>
export const LinkIcon = () => <Line><path d="M7 9a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.8.8M9 7a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.8-.8" /></Line>
export const TrashIcon = () => <Line><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></Line>
export const BackIcon = () => <Line><path d="M9.5 3.5 5 8l4.5 4.5" /></Line>

const dot = (cx: number, cy: number) => <circle key={`${cx}${cy}`} cx={cx} cy={cy} r=".6" fill="currentColor" />

export const WhiteboardIcon = () => (
  <Line><rect x="2" y="2.5" width="12" height="11" rx="2.5" />{[dot(6, 6.5), dot(10, 6.5), dot(6, 10), dot(10, 10)]}</Line>
)
export const TaskboardIcon = () => <Line><rect x="2" y="2.5" width="12" height="11" rx="2.5" /><path d="M6 5v6M10 5v4" /></Line>
export const NoteIcon = () => <Line><path d="M3.5 2.5h6l3 3v8h-9z" /><path d="M9.5 2.5v3h3" /></Line>
export const CommandIcon = () => <Line><path d="M5 4.5 8.5 8 5 11.5M9 11.5h3" /></Line>
