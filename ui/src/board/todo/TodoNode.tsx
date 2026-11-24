// A todo list (#167): its title and progress, the first open items when minimized, the whole list
// editable in place when expanded, and its tags. Edits are ops on the content doc (items.ts); the
// view's own state (caret, hidden ticks, drag, undo) is a machine (todoUi.ts).
import { useMachine } from '@xstate/react'
import { useMemo } from 'react'
import { NodeTags } from '../../tags/NodeTags'
import type { ComponentViewProps } from '../components/viewProps'
import { WriterMark } from '../components/WriterMark'
import { useContent } from '../useBoard'
import { machineInput, runOp } from './actions'
import { todoItems, todoProgress, todoTitle, visibleItems, type TodoOp } from './items'
import { TodoHeader } from './TodoHeader'
import { TodoPreview } from './TodoPreview'
import { appendItem, TodoRows, type TodoApi } from './TodoRows'
import { todoUiMachine } from './todoUi'
import './todo.css'

export function TodoNode({ node, selected, editing, replicas, selection, tags, allTags, boards, writer, style }: ComponentViewProps) {
  const content = useContent(replicas, node.contentId, (doc) => doc)
  const [ui, send] = useMachine(todoUiMachine, { input: machineInput(replicas, node.contentId) })
  const all = useMemo(() => todoItems(content), [content])
  const { done, total } = todoProgress(all)
  const title = todoTitle(content)
  const expanded = node.mode === 'expanded'
  const finish = () => selection.send({ type: 'FINISH_EDIT' })
  const run = (op: TodoOp) => send({ type: 'DID', inverse: runOp(replicas, node.contentId, op) })
  const api: TodoApi = { items: visibleItems(all, ui.context.hideChecked), all, focusId: ui.context.focusId, dragId: ui.context.dragId, run, send, leave: finish }
  return (
    <article
      tabIndex={-1}
      className="node node--todo"
      style={style}
      data-node-id={node.id}
      data-mode={node.mode}
      data-selected={selected || undefined}
      data-writer={writer || undefined}
      aria-label={`Todo list: ${title || 'Untitled'}, ${done} of ${total} done`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) send({ type: 'LEAVE' })
      }}
    >
      <TodoHeader title={title} editing={editing} done={done} total={total} onRename={(next) => replicas.renameDoc(node.contentId, next)} onFinish={finish} />
      {expanded || editing || ui.context.active ? <TodoRows api={api} /> : <TodoPreview items={all} run={run} />}
      {expanded && (
        <footer className="todo__footer" data-board-chrome>
          <button type="button" className="todo__add" onClick={() => appendItem(api)}>Add item</button>
          <button type="button" className="todo__hide" aria-pressed={ui.context.hideChecked} onClick={() => send({ type: 'TOGGLE_HIDE' })}>
            {ui.context.hideChecked ? 'Show ticked' : 'Hide ticked'}
          </button>
        </footer>
      )}
      <NodeTags contentId={node.contentId} title={title} tags={tags} allTags={allTags} boards={boards} />
      <WriterMark writer={writer} />
    </article>
  )
}
