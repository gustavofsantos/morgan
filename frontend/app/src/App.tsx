import type { MorganClient } from '@morgan/client'
import { useMachine, useSelector } from '@xstate/react'

import type { AgentsActor } from './agents/machine'
import { busyBoards, editingNotes } from './agents/works'
import type { WhiteboardActor } from './board/Whiteboard'
import { Finder } from './finder/Finder'
import type { FinderActor } from './finder/machine'
import type { MailActor } from './Lists'
import { ListScreen, menuOf } from './Lists'
import { appMachine } from './machine'
import { MarkdownContext } from './markdown/context'
import type { MarkdownActor } from './markdown/machine'
import type { SettingsActor } from './settings/machine'
import type { TaskboardActor } from './tasks/Taskboard'
import { BoardScreen } from './ui/BoardScreen'
import { Grain } from './ui/Grain'
import { Home, HomeScreen } from './ui/Home'
import { Layer, Panels } from './ui/Panels'
import { Sidebar } from './ui/Sidebar'
import { Toast } from './ui/Toast'

export function App({ client }: { client: MorganClient }) {
  const [state, send] = useMachine(appMachine, { input: { client } })
  const { boards, thumbs, loaded, boardId, current, toast, picking, sidebar, naming, connecting } = state.context
  const tracking = useSelector(state.children.agents as AgentsActor, (agents) => agents.context.tracking)
  const busy = busyBoards(tracking)
  const onBoard = state.matches({ screen: 'board' })
  const onMail = state.matches({ screen: 'mail' })
  const onProjects = state.matches({ screen: 'projects' })
  const listing = onMail || onProjects
  const mailActor = state.children.mail as MailActor
  const mailbox = useSelector(mailActor, (mail) => mail.context)
  const mail = menuOf(mailbox)
  const whiteboard = state.children.whiteboard as WhiteboardActor | undefined
  const taskboard = state.children.taskboard as TaskboardActor | undefined
  return (
    <MarkdownContext value={state.children.markdown as MarkdownActor}>
    <div className="wall">
      <Grain />
      {sidebar ? (
        <Sidebar boards={boards} current={boardId} busy={busy} onHome={() => send({ type: 'home' })}
          onOpen={(id) => send({ type: 'open', id })} onNew={() => send({ type: 'newBoard' })}
          onConnect={() => send({ type: 'connectAgent' })} onSettings={() => send({ type: 'openSettings' })} onFind={() => send({ type: 'find' })} onHide={() => send({ type: 'toggleSidebar' })}
          mail={mail} at={onMail ? mailbox.view : null} onMail={(event) => send({ type: 'mail', event })}
          projectsOn={onProjects} onProjects={() => send({ type: 'projects', event: { type: 'show' } })} />
      ) : null}
      {listing ? (
        <ListScreen screen={onMail ? 'mail' : 'projects'} mail={mailActor} projects={state.children.projects} busy={busy} sidebar={sidebar} send={send} />
      ) : null}
      {onBoard ? (
        <BoardScreen content={current} whiteboard={whiteboard} taskboard={taskboard} addenda={state.children.addenda} projects={state.children.projects} boards={boards} sidebar={sidebar} naming={naming}
          agentNotes={editingNotes(tracking)} busy={boardId != null && busy.has(boardId)}
          onToggleSidebar={() => send({ type: 'toggleSidebar' })} onEditTitle={() => send({ type: 'editTitle' })}
          onRename={(title) => send({ type: 'rename', title })} onCopyAddress={() => send({ type: 'copyAddress' })}
          onConnect={() => send({ type: 'connectAgent' })}
          onCopyNote={(text) => send({ type: 'copyText', text, done: 'Address copied' })}
          onFind={() => send({ type: 'find' })} onOpenBoard={(id) => send({ type: 'open', id })}
          onSendNote={(note, board) => send({ type: 'sendNote', note, board })} />
      ) : null}
      {onBoard || listing ? null : (
        <HomeScreen sidebar={sidebar} onShowSidebar={() => send({ type: 'toggleSidebar' })}
          onFind={() => send({ type: 'find' })} onNew={() => send({ type: 'newBoard' })}>
        <Home boards={boards} thumbs={thumbs} loaded={loaded} wide={!sidebar} busy={busy}
          onOpen={(id) => send({ type: 'open', id })} onRemove={(id) => send({ type: 'remove', id })} />
        </HomeScreen>
      )}
      <Layer />
      {state.matches({ finder: 'open' }) ? <Finder actor={state.children.finder as FinderActor} /> : null}
      <Panels picking={picking} connecting={connecting} send={send}
        settings={state.matches({ settings: 'open' }) ? state.children.settings as SettingsActor : null} />
      <Toast toast={toast} onUndo={() => send({ type: 'undo' })} onOpen={(id) => send({ type: 'open', id })} />
    </div>
    </MarkdownContext>
  )
}
