import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useMemo, useSyncExternalStore, type ComponentProps } from 'react'
import { LocatorContext, type BoardLocator } from './locate'
import { ConnectionLayer } from './ConnectionLayer'
import { connectionsMachine } from './connections'
import { selectionMachine } from './selection'
import { boardTitle, contentTitle, readConnections, readNode, readNodes } from './model'
import type { BoardReplicas } from './replicas'
import { useBoardSession } from './useBoard'
import { bindViewport, INITIAL_VIEW } from './gestures'
import { useElementBinding } from './elementBinding'
import { leftView, rememberLeftView, viewportMachine } from './viewport'
import { BoardSwitcher } from './BoardSwitcher'
import { RemovedList } from './RemovedList'
import { removalToastMachine } from './removalToast'
import { Toolbar, ZoomLabel } from './Toolbar'
import { NodeView } from './NodeView'
import { useSessionSummaries } from './useSessionSummaries'
import { useActiveWriters } from './useActiveWriters'
import { writerFor } from './activeWriters'
import { boardCountFor, tagsFor, useTagIndex } from '../tags/useTagIndex'
import { applyCommand, bindCommandKeys, bindPlacement, boardState } from './commands'
import { doubleClickAction, edgeSelectCommand } from './commandRules'
import { focusMachine } from './focus'
import { contextMenuMachine, type MenuAction } from './contextMenu'
import { ContextMenu } from './ContextMenu'
import { FocusPanel } from './FocusPanel'
import { draftForTarget } from './threads'
import './board.css'

function selectCommentTarget() {
  window.dispatchEvent(new Event('morgan-comment-select'))
}

/** Default for `onSwitchBoard`: without a loader, switching does nothing. */
const keepBoard = () => undefined

export function Board({
  replicas,
  grid = true,
  onSwitchBoard = keepBoard,
  onGoHome,
  notice = '',
}: {
  replicas: BoardReplicas
  grid?: boolean
  /** Opens another board in place of this one. */
  onSwitchBoard?: (boardId: string) => void
  /** Leaves for Whiteboards. Without it the crumb is not shown. */
  onGoHome?: (() => void) | undefined
  /** Why the last switch did not happen. */
  notice?: string
}) {
  const { doc, saveError } = useBoardSession(replicas)
  const boardId = replicas.snapshot().id
  const nodes = useMemo(() => readNodes(doc), [doc])
  const tagIndex = useTagIndex()
  const sessions = useSessionSummaries(replicas)
  const writers = useActiveWriters()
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
  const machines = { actor, selection, connections, replicas, removals }
  // Stable for memoized nodes: the actors are stable refs, and so is `replicas` for a board.
  const removeNode = useCallback(
    (id: string) => applyCommand({ type: 'ARCHIVE', nodeIds: [id], connectionIds: [] }, { actor, selection, connections, replicas, removals }),
    [actor, selection, connections, replicas, removals],
  )
  const runMenuAction = (action: MenuAction, id: string, contentId: string) => {
    if (action === 'open-focus') openFocus(id, true)
    else if (action === 'rename') applyCommand({ type: 'EDIT_TITLE', id }, machines)
    else if (action === 'toggle-mode') replicas.toggleNodeMode(id)
    else if (action === 'edit') applyCommand({ type: 'EDIT_POSTIT', id }, machines)
    else if (action === 'convert') replicas.promotePostit(contentId)
    else removeNode(id)
  }
  const boardRef = useElementBinding((board) => {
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
        if (!state.fullscreen) board.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(state.id)}"]`)?.focus()
      } else if (!state.id && event.key === 'Enter' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && !target?.closest('button, a, input, textarea, select, [contenteditable]')) {
        const ids = selection.getSnapshot().context.ids
        const node = ids.length === 1 ? readNodes(replicas.snapshot().doc).find((item) => item.id === ids[0]) : undefined
        if (node?.kind === 'doc') {
          event.preventDefault()
          event.stopImmediatePropagation()
          openFocus(node.id)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    const stops = [() => window.removeEventListener('keydown', onKey), bindViewport(board, machines), bindPlacement(machines), bindCommandKeys(machines)]
    return () => stops.forEach((stop) => stop())
  })
  const edges = useMemo(() => readConnections(doc, nodes), [doc, nodes])
  const ids = useSelector(selection, ({ context }) => context.marquee?.ids ?? context.ids)
  const selectedIds = useMemo(() => new Set(ids), [ids])
  const editingId = useSelector(selection, ({ context }) => context.editingId)
  const selectEdge = (id: string, edit: boolean) => {
    const command = edgeSelectCommand(id, edit, boardState(machines))
    if (command) applyCommand(command, machines)
  }
  const title = boardTitle(doc) || 'Board'
  const focusedNode = nodes.find((node) => node.id === focusState.id)
  const closeFocus = () => {
    const id = focus.getSnapshot().context.id
    focus.send({ type: 'CLOSE' })
    if (id) document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)?.focus()
  }
  const locate = useCallback((node: { x: number; y: number; w: number; h: number }) => {
    const boardElement = document.querySelector<HTMLElement>('.board')
    const view = actor.getSnapshot().context.view
    actor.send({ type: 'SET_VIEW', view: { ...view, x: (boardElement?.clientWidth ?? 0) / 2 - (node.x + node.w / 2) * view.scale, y: (boardElement?.clientHeight ?? 0) / 2 - (node.y + node.h / 2) * view.scale } })
    if (focus.getSnapshot().context.fullscreen) focus.send({ type: 'FULLSCREEN' })
  }, [actor, focus])
  // The Changes tab asks the board to show a node: centre the view on it and flash it once.
  const locator = useMemo<BoardLocator>(() => ({
    boardId,
    locate: (nodeId: string) => {
      const node = readNodes(replicas.snapshot().doc).find((candidate) => candidate.id === nodeId)
      if (!node) return
      locate(node)
      const element = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(nodeId)}"]`)
      element?.setAttribute('data-located', '')
      window.setTimeout(() => element?.removeAttribute('data-located'), 1600)
    },
  }), [boardId, replicas, locate])
  return (
    <LocatorContext.Provider value={locator}>
    <main
      ref={boardRef}
      className="board"
      data-grid={grid ? undefined : 'off'}
      data-focus-open={!!focusedNode || undefined}
      aria-label={title}
      onPointerDownCapture={(event) => {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.matches('.board__edge-input') && event.target !== active) active.blur()
        if (editingId && !(event.target instanceof Element && event.target.closest('.node__postit-input, .node__title-input'))) {
          selection.send({ type: 'FINISH_EDIT' })
        }
      }}
      onClickCapture={(event) => {
        if (actor.getSnapshot().context.tool !== 'comment' || !(event.target instanceof Element)) return
        if (event.target.closest('[data-board-chrome]')) return
        const target = event.target.closest<HTMLElement>('[data-node-id]')
        const snapshot = replicas.snapshot()
        const node = target?.dataset.nodeId && readNode(snapshot.doc, target.dataset.nodeId)
        if (!node || node.kind !== 'doc') return
        const title = contentTitle(snapshot.contents.get(node.contentId)) || 'Untitled'
        const comment = draftForTarget(node.contentId, title, event.target)
        event.preventDefault()
        event.stopPropagation()
        actor.send({ type: 'SELECT_TOOL', tool: 'pointer' })
        focus.send({ type: 'OPEN', id: node.id, comment, animate: event.detail > 0 })
      }}
      onDoubleClick={(event) => {
        if (!(event.target instanceof Element)) return
        const action = doubleClickAction(
          {
            onChrome: !!event.target.closest('[data-board-chrome], [data-resize-handle]'),
            nodeId: event.target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId,
            onDocHeader: !!event.target.closest('.node--doc .node__header'),
          },
          boardState(machines),
        )
        if (action?.type === 'OPEN_FOCUS') openFocus(action.id, true)
        else if (action) applyCommand(action, machines)
      }}
      onContextMenu={(event) => {
        if (!(event.target instanceof Element)) return
        event.preventDefault() // never the webview's own menu on the board
        const node = event.target.closest('[data-board-chrome]') ? undefined : event.target.closest<HTMLElement>('[data-node-id]')
        const found = node?.dataset.nodeId ? nodes.find((item) => item.id === node.dataset.nodeId) : undefined
        if (!found || actor.getSnapshot().context.tool !== 'pointer') return
        // The context-menu key reports no pointer position: open at the node instead.
        const rect = node?.getBoundingClientRect()
        const keyboard = event.clientX === 0 && event.clientY === 0 && rect
        menu.send({ type: 'OPEN', x: keyboard ? rect.left + 16 : event.clientX, y: keyboard ? rect.top + 16 : event.clientY, target: { nodeId: found.id, kind: found.kind, mode: found.mode } })
      }}
    >
      <div className="board__world">
        <ConnectionLayer actor={connections} nodes={nodes} edges={edges} replicas={replicas} focusedNodes={selectedIds} selectEdge={selectEdge} />
        {nodes.map((node) => (
          <NodeView
            key={node.id}
            node={node}
            selected={selectedIds.has(node.id)}
            editing={editingId === node.id}
            replicas={replicas}
            selection={selection}
            tags={tagsFor(tagIndex, node.contentId)}
            allTags={tagIndex.tags}
            boards={boardCountFor(tagIndex, node.contentId)}
            session={node.kind === 'session' ? sessions[node.contentId] : undefined}
            writer={node.kind === 'session' ? undefined : writerFor(writers, node, boardId)}
          />
        ))}
        <div className="board__marquee" aria-hidden="true" hidden />
      </div>
      <div className="board__ghost" aria-hidden="true" hidden />
      {nodes.length === 0 && <p className="board__empty">Empty board. Press D for a document or N for a post-it.</p>}
      <BoardSwitcher currentId={boardId} title={title} onOpen={onSwitchBoard} onHome={onGoHome} extra={<RemovedList key={boardId} boardId={boardId} />} />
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
      {saveError ? (
        <div className="board__chip board__save-error" role="status" data-board-chrome title={saveError}>
          Not saved yet. Your changes are kept; retrying.
        </div>
      ) : null}
      {menuState.matches('open') && menuState.context.target && (
        <ContextMenu
          x={menuState.context.x}
          y={menuState.context.y}
          target={menuState.context.target}
          onClose={() => menu.send({ type: 'CLOSE' })}
          onChoose={(action) => {
            const target = menuState.context.target
            menu.send({ type: 'CLOSE' })
            const node = target && nodes.find((item) => item.id === target.nodeId)
            if (node) runMenuAction(action, node.id, node.contentId)
          }}
        />
      )}
      <ZoomLabel actor={actor} />
      <Toolbar actor={actor} selectComment={focusedNode ? selectCommentTarget : undefined} />
    </main>
    {focusedNode && <LiveFocusPanel key={focusedNode.id} node={focusedNode} nodes={nodes} edges={edges} replicas={replicas} fullscreen={focusState.fullscreen} animate={focusState.animate} initialDraft={focusState.comment} close={closeFocus} toggleFullscreen={() => focus.send({ type: 'FULLSCREEN' })} locate={locate} />}
    </LocatorContext.Provider>
  )
}

function LiveFocusPanel(props: Omit<ComponentProps<typeof FocusPanel>, 'content' | 'contents'>) {
  const contents = useSyncExternalStore(props.replicas.subscribe, () => props.replicas.snapshot().contents)
  const content = contents.get(props.node.contentId)
  return <FocusPanel {...props} content={content} contents={contents} />
}
