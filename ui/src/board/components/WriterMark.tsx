/** "Ledger retry editing": a `warn-dot` and the writer's name, while an agent writes to the node. */
export function WriterMark({ writer }: { writer: string | undefined }) {
  if (!writer) return null
  return (
    <output className="node__writer" data-board-chrome>
      <i className="node__writer-dot" aria-hidden="true" />
      <span className="node__writer-name">{writer}</span> editing
    </output>
  )
}
