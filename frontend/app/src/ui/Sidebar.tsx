import type { Agent, Board } from '@morgan/protocol'

import type { MailEvent } from '../mail/machine'
import type { View } from '../mail/views'
import { INBOX, mailboxOf } from '../mail/views'
import { FolderIcon, HashIcon, HomeIcon, InboxIcon, LinkIcon, PlusIcon, SearchIcon, SettingsIcon, SidebarIcon, TaskboardIcon, WhiteboardIcon } from './icons'

/** What the menu shows of the mailboxes: the agents, how many threads need you, and which mailboxes have one. */
export interface MailMenu { agents: Agent[]; needs: number; needing: ReadonlySet<string> }

interface Props {
  boards: Board[]
  current: string | null
  /** Boards an agent is writing on now. */
  busy: ReadonlySet<string>
  onHome: () => void
  onOpen: (id: string) => void
  onNew: () => void
  onConnect: () => void
  onSettings: () => void
  onFind: () => void
  onHide?: () => void
  mail?: MailMenu
  /** The mail view on screen, if the mail screen is. */
  at?: View | null
  onMail?: (event: MailEvent) => void
  /** Projects is on screen. */
  projectsOn?: boolean
  onProjects?: () => void
}

/** The orange dot of a board an agent is writing on. */
export const BusyDot = ({ label = 'An agent is writing' }: { label?: string }) => <span className="busy-dot" role="img" aria-label={label} />

export function BoardIcon({ board }: { board: Pick<Board, 'layout'> }) {
  return board.layout === 'taskboard' ? <TaskboardIcon /> : <WhiteboardIcon />
}

type Section = Pick<Props, 'current' | 'busy' | 'onOpen'> & { name: string; boards: Board[] }

/** One kind of board under its label; a kind with no boards shows no label. */
function Boards({ name, boards, current, busy, onOpen }: Section) {
  if (boards.length === 0) return null
  return (
    <>
      <div className="label">{name}</div>
      {boards.map((board) => (
        <button key={board.id} type="button" className={board.id === current ? 'row on' : 'row'} onClick={() => onOpen(board.id)}>
          <BoardIcon board={board} />
          <span className="grow">{board.title}</span>
          {busy.has(board.id) ? <BusyDot /> : null}
        </button>
      ))}
    </>
  )
}

type AgentsProps = { mail: MailMenu; at: View | null; busy: ReadonlySet<string>; onMail: (event: MailEvent) => void }

/** The agents under their label, each opening its mailbox; + adds one. */
function Agents({ mail, at, busy, onMail }: AgentsProps) {
  return (
    <>
      <div className="label label-row">
        <span className="grow">Agents</span>
        <button type="button" className="icon-button tiny" aria-label="New agent" title="New agent" onClick={() => onMail({ type: 'edit', agent: null })}><PlusIcon /></button>
      </div>
      {mail.agents.map((agent) => (
        <button key={agent.id} type="button" className={at?.kind === 'agent' && at.agent === agent.id ? 'row on' : 'row'}
          onClick={() => onMail({ type: 'show', view: mailboxOf(agent.id) })}>
          <HashIcon />
          <span className="grow">{agent.mailbox}</span>
          {busy.has(agent.id) ? <span className="idle-dot running" role="img" aria-label="Running" /> : null}
          {mail.needing.has(agent.id) ? <BusyDot label="Needs you" /> : null}
        </button>
      ))}
    </>
  )
}

type TopProps = { home: boolean; inbox: boolean; needs: number; onHome: () => void; onMail: (event: MailEvent) => void }

/** Home, and Inbox with how many threads need you. */
function Top({ home, inbox, needs, onHome, onMail }: TopProps) {
  return (
    <>
      <button type="button" className={home ? 'row on' : 'row'} onClick={onHome}><HomeIcon />Home</button>
      <button type="button" className={inbox ? 'row on' : 'row'} onClick={() => onMail({ type: 'show', view: INBOX })}>
        <InboxIcon /><span className="grow">Inbox</span>{needs > 0 ? <span className="count" aria-label={`${needs} need you`}>{needs}</span> : null}
      </button>
    </>
  )
}

const ignore = () => {}
const NO_MAIL: MailMenu = { agents: [], needs: 0, needing: new Set() }

/** The side menu (design V3): Morgan and ⌘K on top, Home, Inbox, the agents and boards, and New, Connect and Settings below. */
export function Sidebar({ boards, current, busy, onHome, onOpen, onNew, onConnect, onSettings, onFind, onHide, mail = NO_MAIL, at = null, onMail = ignore, projectsOn = false, onProjects = ignore }: Props) {
  const of = (layout: Board['layout']) => boards.filter((board) => board.layout === layout)
  return (
    <nav className="sidebar" aria-label="Menu">
      <div className="brand-row">
        <span className="grow">Morgan</span>
        <button type="button" className="icon-button" aria-label="Find or run" title="Find or run (⌘K)" onClick={onFind}><SearchIcon /></button>
        {onHide == null ? null : (
          <button type="button" className="icon-button" aria-label="Show or hide the menu" onClick={onHide}><SidebarIcon /></button>
        )}
      </div>
      <Top home={current == null && at == null && !projectsOn} inbox={at?.kind === 'inbox'} needs={mail.needs} onHome={onHome} onMail={onMail} />
      <div className="sections">
        <Agents mail={mail} at={at} busy={busy} onMail={onMail} />
        <button type="button" className={projectsOn ? 'row on gap' : 'row gap'} onClick={onProjects}><FolderIcon />Projects</button>
        <Boards name="Whiteboards" boards={of('whiteboard')} current={current} busy={busy} onOpen={onOpen} />
        <Boards name="Kanbans" boards={of('taskboard')} current={current} busy={busy} onOpen={onOpen} />
      </div>
      <div className="divider" />
      <button type="button" className="row quiet" onClick={onNew}><PlusIcon />New board</button>
      <button type="button" className="row quiet" onClick={onConnect}><LinkIcon />Connect an agent</button>
      <button type="button" className="row" onClick={onSettings}><SettingsIcon /><span className="grow">Settings</span><span className="keys">⌘,</span></button>
    </nav>
  )
}
