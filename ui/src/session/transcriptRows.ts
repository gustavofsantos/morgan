// The transcript as rows: which stored items show, which tool calls fold into "N tool calls", and
// which edits show as a diff row. Pure, so the rules are tested without the DOM and the component
// only draws rows. A new kind of row (shell output, a file read) is a new case here and in the view.
import type { ToolOutcome, TranscriptItem } from './sessionCore'
import type { SessionView } from './sessionStream'
import { describeTool } from './toolLines'
import { toolOutcomes, toolStatus, type ToolStatus } from './transcriptView'

export type ToolCallItem = { id: string; name: string; arguments: unknown }

/** An edit's diff summary, shown in place of its tool line; activating it opens the turn in Changes. */
export type EditPreview = { title: string; turn: number; added: number; removed: number }

/** A stored message, reasoning summary or notice. */
export type ItemRow = { kind: 'item'; key: string; item: TranscriptItem }
export type ToolRow = { kind: 'tool'; key: string; call: ToolCallItem; outcome: ToolOutcome | null; status: ToolStatus }
/** Two or more completed background calls in a row (reads, searches), folded. */
export type GroupRow = { kind: 'group'; key: string; calls: ToolRow[] }
export type EditRow = { kind: 'edit'; key: string; call: ToolCallItem; preview: EditPreview }
export type TranscriptRow = ItemRow | ToolRow | GroupRow | EditRow

/** Results show on their call's line, and reasoning with no summary has nothing to show. */
function hidden(item: TranscriptItem): boolean {
  return 'ToolResult' in item || ('Assistant' in item && 'Reasoning' in item.Assistant && !item.Assistant.Reasoning.summary)
}

/**
 * Keys follow the item's index, so a row keeps its key as the transcript grows; a group takes its
 * first call's key. Completed calls that belong to no Activity view other than Changes fold together;
 * edits, running, failed and interrupted calls stay visible and end a group.
 */
export function transcriptRows(
  { items, tools: running, state }: Pick<SessionView, 'items' | 'tools' | 'state'>,
  previews?: Readonly<Record<string, EditPreview>>,
): TranscriptRow[] {
  const outcomes = toolOutcomes(items)
  const rows: TranscriptRow[] = []
  let background: ToolRow[] = []
  const flush = () => {
    if (background.length === 1) rows.push(background[0])
    if (background.length > 1) rows.push({ kind: 'group', key: `group-${background[0].key}`, calls: background })
    background = []
  }
  items.forEach((item, index) => {
    if (hidden(item)) return
    const key = `item-${index}`
    if (!('Assistant' in item && 'ToolCall' in item.Assistant)) {
      flush()
      rows.push({ kind: 'item', key, item })
      return
    }
    const call = item.Assistant.ToolCall
    const outcome = outcomes.get(call.id) ?? null
    const status = toolStatus(call.id, outcomes, running, state)
    const row: ToolRow = { kind: 'tool', key, call, outcome, status }
    if (status === 'done' && describeTool(call.name, call.arguments, outcome, status).view !== 'changes') {
      background.push(row)
      return
    }
    flush()
    const preview = status === 'done' ? previews?.[call.id] : undefined
    rows.push(preview ? { kind: 'edit', key, call, preview } : row)
  })
  flush()
  return rows
}
