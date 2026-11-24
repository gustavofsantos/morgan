// The DOM view of each component kind (#153), beside its spec in registry.ts. A kind this build
// does not know gets the placeholder.
import type { ComponentType } from 'react'
import type { NodeKind } from '../model'
import { DocNode } from './DocNode'
import { PlaceholderNode } from './PlaceholderNode'
import { PostitNode } from './PostitNode'
import { SessionNode } from './SessionNode'
import { TerminalNode } from './TerminalNode'
import { TodoNode } from '../todo/TodoNode'
import type { ComponentViewProps } from './viewProps'

export const VIEWS: Record<NodeKind, ComponentType<ComponentViewProps>> = {
  doc: DocNode,
  postit: PostitNode,
  session: SessionNode,
  terminal: TerminalNode,
  todo: TodoNode,
}

/** The view for a node's kind; the placeholder for a kind this build does not know. */
export const viewOf = (kind: string): ComponentType<ComponentViewProps> => (VIEWS as Record<string, ComponentType<ComponentViewProps>>)[kind] ?? PlaceholderNode
