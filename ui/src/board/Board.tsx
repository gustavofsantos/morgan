import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { LocatorContext } from './locate'
import { useBoardLocator } from './useBoardLocator'
import { ConnectionLayer } from './ConnectionLayer'
import { connectionsMachine } from './connections'
import { selectionMachine } from './selection'
import type { OpenBoard } from './openBoard'
import { SaveStatus } from './SaveStatus'
import { bindViewport, INITIAL_VIEW } from './gestures'
import { useElementBinding } from './elementBinding'
import { leftView, rememberLeftView, viewportMachine } from './viewport'
import { BoardSwitcher } from './BoardSwitcher'
import { RemovedList } from './RemovedList'
import { removalToastMachine } from './removalToast'
import { Toolbar, ZoomLabel } from './Toolbar'
import { BoardIndex } from './BoardIndex'
import { boardMouseHandlers } from './boardMouse'
import { useBoardRenderer } from './render/useBoardRenderer'
import { applyCommand, applyMenuAction, bindCommandKeys, bindPlacement, boardState } from './commands'
import { edgeSelectCommand } from './commandRules'
import { focusMachine } from './focus'
import { contextMenuMachine, type MenuAction } from './contextMenuMachine'
import { ContextMenu } from './ContextMenu'
import { LiveFocusPanel } from './LiveFocusPanel'
import './board.css'

function selectCommentTarget() {
  window.dispatchEvent(new Event('morgan-comment-select'))
}

/** Default for `onSwitchBoard`: without a loader, switching does nothing. */
const keepBoard = () => undefined

/** Listens to the board's own keys on the window until stopped. */
function listenKeys(onKey: (event: KeyboardEvent) => void): () => void {
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}

export function Board({
  board,
  grid = true,
  onSwitchBoard = keepBoard,
  onGoHome,
  notice = '',
  readOnly = false,
  history,
  banner,
}: {
  /** The open board: records in its scene store, content docs in its replicas. */
  board: OpenBoard
  grid?: boolean
  /** Opens another board in place of this one. */
  onSwitchBoard?: (boardId: string) => void
  /** Leaves for Whiteboards. Without it the crumb is not shown. */
  onGoHome?: (() => void) | undefined
  /** Why the last switch did not happen. */
  notice?: string
  /** An earlier version (#154): pan and zoom only; nothing on it can be created, moved or edited. */
  readOnly?: boolean
  /** The History chip and its panel, after the board title. */
  history?: ReactNode
  /** Shown in place of the toolbar on an earlier version. */
  banner?: ReactNode
}) {
  const { id: boardId, replicas } = board
  // The board re-renders on a scene change; a node whose record did not change keeps its object, so its memoized view does not.
  const view = useSyncExternalStore(board.view.subscribe, board.view.getSnapshot)
  const { nodes, edges } = view
  const selection = useActorRef(selectionMachine)
  const connections = useActorRef(connectionsMachine)
  const focus = useActorRef(focusMachine)
  const focusState = useSelector(focus, ({ context }) => context)
  const menu = useActorRef(contextMenuMachine)
  const menuState = useSelector(menu, (state) => state)
  const openFocus = useCallback((id: string, animate = false) => focus.send({ type: 'OPEN', id, animate }), [focus])

  const actor = useActorRef(viewportMachine, { input: { view: leftView(boardId) ?? INITIAL_VIEW } })
  // Records the view on each change, so switching away and back lands where the board was left.
  // An external-store subscription, not an effect: the snapshot never changes, so nothing re-renders.
  useSyncExternalStore(
    useCallback(
      (notify: () => void) => {
        const subscription = actor.subscribe((snapshot) => {
          rememberLeftView(boardId, snapshot.context.view)
          notify()
        })
        return () => subscription.unsubscribe()
      },
      [actor, boardId],
    ),
    () => null,
  )
  const removals = useActorRef(removalToastMachine)
  const toast = useSelector(removals, (state) => (state.matches('shown') ? state.context.message : ''))
  const machines = { actor, selection, connections, board, removals }
  const runMenuAction = (action: MenuAction, node: { id: string; contentId: string }) => {
    if (action === 'open-focus') openFocus(node.id, true)
    else applyMenuAction(action, node, machines)
  }
  const renderer = useBoardRenderer({ actor, selection, connections, board })
  const ids = useSelector(selection, ({ context }) => context.marquee?.ids ?? context.ids)
  const selectedIds = useMemo(() => new Set(ids), [ids])
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  function selectEdge(id: string, edit: boolean) {
    const command = edgeSelectCommand(id, edit, boardState(machines))
    if (command) applyCommand(command, machines)
  }
  const title = view.title || 'Board'
  const focusedNode = nodes.find((node) => node.id === focusState.id)
  const closeFocus = () => {
    const id = focus.getSnapshot().context.id
    focus.send({ type: 'CLOSE' })
    if (id) document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)?.focus()
  }
  const { locate, locator } = useBoardLocator({ board, actor, focus })
  const boardRef = useElementBinding((main) => {
    const onKey = (event: KeyboardEvent) => {
      const state = focus.getSnapshot().context
      const target = event.target instanceof Element ? event.target : null
      if (event.key.toLowerCase() === 'm' && !event.metaKey && !event.ctrlKey && !event.altKey && !target?.closest('input, textarea, [contenteditable]')) {
        if (state.id) selectCommentTarget()
        else actor.send({ type: 'SELECT_TOOL', tool: 'comment' })
        event.preventDefault()
        return
      }
      if (state.id && event.key === 'Escape' && !event.defaultPrevented) {
        if (document.querySelector('[data-comment-open]')) {
          event.preventDefault()
          event.stopImmediatePropagation()
          window.dispatchEvent(new Event('morgan-comment-escape'))
          return
        }
        if (target?.closest('[contenteditable], input, textarea') && !target.closest('.focus-panel__title')) {
          event.preventDefault()
          event.stopImmediatePropagation()
          document.querySelector<HTMLElement>('.focus-panel')?.focus()
          return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
        focus.send({ type: 'ESCAPE' })
        if (!state.fullscreen) main.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(state.id)}"]`)?.focus()
      } else if (!state.id && event.key === 'Enter' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && !target?.closest('button, a, input, textarea, select, [contenteditable]')) {
        const ids = selection.getSnapshot().context.ids
        const node = ids.length === 1 ? board.view.getSnapshot().node(ids[0]) : undefined
        if (node?.kind === 'doc') {
          event.preventDefault()
          event.stopImmediatePropagation()
          openFocus(node.id)
        }
      }
    }
    const editing = readOnly ? [] : [listenKeys(onKey), bindPlacement(machines), bindCommandKeys(machines)]
    const stops = [renderer.mount(main, { selectEdge, locator }), bindViewport(main, machines), ...editing]
    return () => stops.forEach((stop) => stop())
  })
  return (
    <LocatorContext.Provider value={locator}>
    <main
      ref={boardRef}
      className="board"
      data-grid={grid ? undefined : 'off'}
      data-focus-open={!!focusedNode || undefined}
      data-readonly={readOnly || undefined}
      aria-label={title}
      onPointerDownCapture={(event) => {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.matches('.board__edge-input') && event.target !== active) active.blur()
        if (editingId && !(event.target instanceof Element && event.target.closest('.node__postit-input, .node__title-input'))) {
          selection.send({ type: 'FINISH_EDIT' })
        }
      }}
      {...(readOnly ? {} : boardMouseHandlers({ machines, focus, menu, openFocus }))}
    >
      <div className="board__world">
        <ConnectionLayer actor={connections} nodes={nodes} edges={edges} board={board} selectEdge={selectEdge} />
      </div>
      <BoardIndex nodes={nodes} edges={edges} replicas={replicas} selectedIds={selectedIds} connections={connections} selectEdge={selectEdge} />
      {nodes.length === 0 && <p className="board__empty">Empty board. Press D for a document or N for a post-it.</p>}
      <BoardSwitcher currentId={boardId} title={title} onOpen={onSwitchBoard} onHome={onGoHome} extra={<>{history}{readOnly ? null : <RemovedList key={boardId} boardId={boardId} />}</>} />
      {toast ? (
        <div className="board__chip board__toast" role="status" data-board-chrome>
          {toast}
          <button type="button" onClick={() => applyCommand({ type: 'UNDO_ARCHIVE' }, machines)}>Undo</button>
        </div>
      ) : null}
      {notice ? (
        <div className="board__chip board__save-error" role="status" data-board-chrome>
          {notice}
        </div>
      ) : null}
      <SaveStatus board={board} />
      {menuState.matches('open') && menuState.context.target && (
        <ContextMenu
          x={menuState.context.x}
          y={menuState.context.y}
          target={menuState.context.target}
          onClose={() => menu.send({ type: 'CLOSE' })}
          onChoose={(action) => {
            const target = menuState.context.target
            menu.send({ type: 'CLOSE' })
            const node = target && view.node(target.nodeId)
            if (node) runMenuAction(action, node)
          }}
        />
      )}
      <ZoomLabel actor={actor} />
      {readOnly ? banner : <Toolbar actor={actor} selectComment={focusedNode ? selectCommentTarget : undefined} />}
    </main>
    {focusedNode && <LiveFocusPanel key={focusedNode.id} node={focusedNode} nodes={nodes} edges={edges} replicas={replicas} fullscreen={focusState.fullscreen} animate={focusState.animate} initialDraft={focusState.comment} close={closeFocus} toggleFullscreen={() => focus.send({ type: 'FULLSCREEN' })} locate={locate} />}
    </LocatorContext.Provider>
  )
}
