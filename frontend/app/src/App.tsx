import type { MorganClient } from '@morgan/client'
import { useMachine } from '@xstate/react'

import type { WhiteboardActor } from './board/Whiteboard'
import { appMachine } from './machine'
import { BoardScreen } from './ui/BoardScreen'
import { Chooser } from './ui/Chooser'
import { Grain } from './ui/Grain'
import { Home } from './ui/Home'
import { SidebarIcon, SearchIcon } from './ui/icons'
import { Sidebar } from './ui/Sidebar'
import { Toast } from './ui/Toast'

export function App({ client }: { client: MorganClient }) {
  const [state, send] = useMachine(appMachine, { input: { client } })
  const { boards, loaded, boardId, current, toast, picking, sidebar, naming } = state.context
  const onBoard = state.matches({ screen: 'board' })
  const whiteboard = state.children.whiteboard as WhiteboardActor | undefined
  const ownActions = onBoard && current?.board.layout === 'whiteboard'
  return (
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
          <button type="button" className="icon-button" aria-label="Achar ou executar" disabled><SearchIcon /></button>
          <button type="button" className="primary" onClick={() => send({ type: 'newBoard' })}>+ Novo quadro</button>
        </div>
      )}
      {sidebar ? (
        <Sidebar boards={boards} current={boardId} onHome={() => send({ type: 'home' })}
          onOpen={(id) => send({ type: 'open', id })} onNew={() => send({ type: 'newBoard' })} />
      ) : null}
      {onBoard ? (
        <BoardScreen content={current} whiteboard={whiteboard} naming={naming}
          onToggleSidebar={() => send({ type: 'toggleSidebar' })} onEditTitle={() => send({ type: 'editTitle' })}
          onRename={(title) => send({ type: 'rename', title })} onCopyAddress={() => send({ type: 'copyAddress' })} />
      ) : (
        <Home boards={boards} loaded={loaded} wide={!sidebar}
          onOpen={(id) => send({ type: 'open', id })} onRemove={(id) => send({ type: 'remove', id })} />
      )}
      {picking ? <Chooser onPick={(layout) => send({ type: 'create', layout })} onCancel={() => send({ type: 'cancelNew' })} /> : null}
      <Toast toast={toast} onUndo={() => send({ type: 'undo' })} />
    </div>
  )
}
