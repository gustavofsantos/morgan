// The focus panel over the board, reading the open node's content from the board's replicas.
import { useSyncExternalStore, type ComponentProps } from 'react'
import { FocusPanel } from './FocusPanel'

export function LiveFocusPanel(props: Omit<ComponentProps<typeof FocusPanel>, 'content' | 'contents'>) {
  const contents = useSyncExternalStore(props.replicas.subscribe, () => props.replicas.snapshot().contents)
  const content = contents.get(props.node.contentId)
  return <FocusPanel {...props} content={content} contents={contents} />
}
