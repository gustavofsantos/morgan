import type { MorganClient } from '@morgan/client'
import { useMachine, useSelector } from '@xstate/react'

import type { AgentsActor } from './agents/machine'
import { busyBoards, editingNotes } from './agents/works'
import type { WhiteboardActor } from './board/Whiteboard'
import { Finder } from './finder/Finder'
import type { FinderActor } from './finder/machine'
import { appMachine } from './machine'
import { MarkdownContext } from './markdown/context'
import type { MarkdownActor } from './markdown/machine'
import type { SettingsActor } from './settings/machine'
import type { TaskboardActor } from './tasks/Taskboard'
import { BoardScreen } from './ui/BoardScreen'
import { Grain } from './ui/Grain'
import { Home } from './ui/Home'
import { SidebarIcon, SearchIcon } from './ui/icons'
import { Panels } from './ui/Panels'
import { Sidebar } from './ui/Sidebar'
import { Toast } from './ui/Toast'

export function App({ client }: { client: MorganClient }) {
  const [state, send] = useMachine(appMachine, { input: { client } })
  const { boards, thumbs, loaded, boardId, current, toast, picking, sidebar, naming, connecting } = state.context
  const tracking = useSelector(state.children.agents as AgentsActor, (agents) => agents.context.tracking)
  const busy = busyBoards(tracking)
  const onBoard = state.matches({ screen: 'board' })
  const whiteboard = state.children.whiteboard as WhiteboardActor | undefined
  const taskboard = state.children.taskboard as TaskboardActor | undefined
  const ownActions = onBoard && current != null
  return (
    <MarkdownContext value={state.children.markdown as MarkdownActor}>
    <div className="wall">
      <Grain />
      {onBoard ? null : (
        <div className="float pill brand">
          <button type="button" className="icon-button" aria-label="Mostrar ou esconder o menu" onClick={() => send({ type: 'toggleSidebar' })}>
            <SidebarIcon />
          </button>
          Morgan
        </div>
      )}
      {ownActions ? null : (
        <div className="float pill actions">
          <button type="button" className="icon-button" aria-label="Achar ou executar" title="Achar ou executar (⌘K)" onClick={() => send({ type: 'find' })}><SearchIcon /></button>
          <button type="button" className="primary" onClick={() => send({ type: 'newBoard' })}>+ Novo quadro</button>
        </div>
      )}
      {sidebar ? (
        <Sidebar boards={boards} current={boardId} busy={busy} onHome={() => send({ type: 'home' })}
          onOpen={(id) => send({ type: 'open', id })} onNew={() => send({ type: 'newBoard' })}
          onConnect={() => send({ type: 'connectAgent' })} onSettings={() => send({ type: 'openSettings' })} onFind={() => send({ type: 'find' })} />
      ) : null}
      {onBoard ? (
        <BoardScreen content={current} whiteboard={whiteboard} taskboard={taskboard} addenda={state.children.addenda} boards={boards} sidebar={sidebar} naming={naming}
          agentNotes={editingNotes(tracking)} busy={boardId != null && busy.has(boardId)}
          onToggleSidebar={() => send({ type: 'toggleSidebar' })} onEditTitle={() => send({ type: 'editTitle' })}
          onRename={(title) => send({ type: 'rename', title })} onCopyAddress={() => send({ type: 'copyAddress' })}
          onCopyNote={(text) => send({ type: 'copyText', text, done: 'Endereço copiado' })}
          onFind={() => send({ type: 'find' })} onOpenBoard={(id) => send({ type: 'open', id })}
          onSendNote={(note, board) => send({ type: 'sendNote', note, board })} />
      ) : (
        <Home boards={boards} thumbs={thumbs} loaded={loaded} wide={!sidebar} busy={busy}
          onOpen={(id) => send({ type: 'open', id })} onRemove={(id) => send({ type: 'remove', id })} />
      )}
      {state.matches({ finder: 'open' }) ? <Finder actor={state.children.finder as FinderActor} /> : null}
      <Panels picking={picking} connecting={connecting} send={send}
        settings={state.matches({ settings: 'open' }) ? state.children.settings as SettingsActor : null} />
      <Toast toast={toast} onUndo={() => send({ type: 'undo' })} onOpen={(id) => send({ type: 'open', id })} />
    </div>
    </MarkdownContext>
  )
}
