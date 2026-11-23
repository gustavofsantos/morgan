// What every component view gets from the board (#153): its node, selection and edit state, the
// replicas to read and write its content, and the shared facts the overlay reads for it.
import type { CSSProperties } from 'react'
import type { ActorRefFrom } from 'xstate'
import type { SessionSummary } from '../../session/sessionCore'
import type { TagRef } from '../../tags/core'
import type { BoardNode } from '../model'
import type { BoardReplicas } from '../replicas'
import type { selectionMachine } from '../selection'

export type ComponentViewProps = {
  node: BoardNode
  selected: boolean
  editing: boolean
  replicas: BoardReplicas
  selection: ActorRefFrom<typeof selectionMachine>
  /** The active tags of this node's content. */
  tags: readonly TagRef[]
  /** How many boards this node's content sits on. */
  boards: number
  /** Every active tag, for autocomplete and merge. */
  allTags: readonly TagRef[]
  /** The session a session node shows, once read. */
  session?: SessionSummary | undefined
  /** Who is writing to this node right now: an agent's name, for the editing mark. */
  writer?: string | undefined
  /** Position and size, following the gesture preview's CSS variables. */
  style: CSSProperties
}
