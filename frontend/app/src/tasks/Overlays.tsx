import { createPortal } from 'react-dom'

import { LAYER } from '../ui/layer'
import { Display } from './Display'
import { shown } from './logic'
import { Picker } from './Picker'
import { StatusSettings } from './StatusSettings'
import { TaskPage } from './TaskPage'
import type { TaskboardContext, TaskboardEvent } from './types'

type Send = (event: TaskboardEvent) => void

/** The notice while a task waits to go to its agent: Undo keeps it here. */
function Assigning({ ctx, send }: { ctx: TaskboardContext; send: Send }) {
  const held = ctx.assigning
  if (held == null) return null
  const key = ctx.tasks[held.id]?.key ?? 'The task'
  return (
    <div className="assign-toast" role="status">
      <span>{key} goes to {held.name}'s mailbox</span>
      <button type="button" onClick={() => send({ type: 'undoAssign' })}>Undo</button>
      <button type="button" onClick={() => send({ type: 'sendAssign' })}>Send now</button>
    </div>
  )
}

/**
 * What opens over the board goes in the wall's layer for it, not in the board: the board is a fixed layer,
 * so the top bar and the menu would draw over anything inside it, whatever its z-index. Outside an app (a
 * story), on the page itself.
 */
export function Overlays({ ctx, send, sidebar, onCopy }: { ctx: TaskboardContext; send: Send; sidebar: boolean; onCopy?: (address: string) => void }) {
  const board = ctx.board
  if (board == null) return null
  const tasks = shown(ctx.tasks, ctx.pending)
  const open = tasks.find((task) => task.id === ctx.open)
  const picked = ctx.picking == null ? undefined : tasks.find((task) => task.id === ctx.picking?.id)
  return createPortal(
    <>
      {open == null ? null : (
        <TaskPage key={open.id} task={open} board={board} agents={ctx.agents} thread={ctx.thread}
          held={ctx.assigning?.id === open.id} send={send} onCopy={onCopy} wide={!sidebar} />
      )}
      {picked == null || ctx.picking == null ? null : (
        <Picker key={`${ctx.picking.picker}${picked.id}`} kind={ctx.picking.picker} task={picked} board={board} agents={ctx.agents} send={send} />
      )}
      {ctx.settings ? <StatusSettings board={board} send={send} /> : null}
      {ctx.display ? <Display ctx={ctx} send={send} /> : null}
      <Assigning ctx={ctx} send={send} />
    </>,
    document.getElementById(LAYER) ?? document.body,
  )
}
