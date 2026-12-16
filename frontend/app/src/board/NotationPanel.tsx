import type { Arrow, Diagram, EdgeType, NodeType, NotationChange } from '@morgan/protocol'

import { NOTE_COLORS } from './colors'

interface Props {
  diagram: Diagram
  /** Members per node type of this diagram. */
  usage: Record<string, number>
  onChange: (change: NotationChange) => void
  onRename: (title: string) => void
  onClose: () => void
}

const ARROWS: { id: Arrow; label: string }[] = [
  { id: 'fim', label: 'Com seta' },
  { id: 'dois_lados', label: 'Nos dois lados' },
  { id: 'nenhuma', label: 'Sem seta' },
]

const members = (count: number) => (count === 0 ? 'Sem membros' : `${count} ${count === 1 ? 'membro' : 'membros'}`)

/** A name that is saved when its field is left or Enter is pressed; an empty one keeps the old name. */
function NameField({ label, value, onSave }: { label: string; value: string; onSave: (name: string) => void }) {
  return (
    <input key={value} aria-label={label} defaultValue={value} className="name-field"
      onBlur={(event) => {
        const next = event.currentTarget.value.trim()
        if (next === '') event.currentTarget.value = value
        else if (next !== value) onSave(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') event.currentTarget.value = value
      }} />
  )
}

function NodeTypeRow({ type, used, onChange }: { type: NodeType; used: number; onChange: Props['onChange'] }) {
  return (
    <li className="type-row">
      <div className="swatches" role="group" aria-label={`Cor de ${type.name}`}>
        {NOTE_COLORS.map((color) => (
          <button key={color.id} type="button" className={color.id === type.color ? 'swatch on' : 'swatch'} aria-label={color.name}
            aria-pressed={color.id === type.color} style={{ background: color.fill }}
            onClick={() => onChange({ op: 'updateNodeType', node_type: type.id, color: color.id })} />
        ))}
      </div>
      <NameField label="Nome do tipo" value={type.name}
        onSave={(name) => onChange({ op: 'updateNodeType', node_type: type.id, name })} />
      <span className="type-count">{members(used)}</span>
      <button type="button" className="type-remove" disabled={used > 0}
        title={used > 0 ? 'Tipo em uso não pode ser excluído' : undefined}
        onClick={() => onChange({ op: 'removeNodeType', node_type: type.id })}>Remover</button>
    </li>
  )
}

function EdgeTypeRow({ type, onChange }: { type: EdgeType; onChange: Props['onChange'] }) {
  return (
    <li className="type-row">
      <NameField label="Nome da conexão" value={type.name}
        onSave={(name) => onChange({ op: 'updateEdgeType', edge_type: type.id, name })} />
      <select aria-label={`Seta de ${type.name}`} value={type.arrow}
        onChange={(event) => onChange({ op: 'updateEdgeType', edge_type: type.id, arrow: event.currentTarget.value as Arrow })}>
        {ARROWS.map((arrow) => <option key={arrow.id} value={arrow.id}>{arrow.label}</option>)}
      </select>
    </li>
  )
}

/** The notation of one diagram: its name, its node types (with the members that use them), and its connection types. */
export function NotationPanel({ diagram, usage, onChange, onRename, onClose }: Props) {
  const { notation } = diagram
  return (
    <aside className="float notation-panel" aria-label="Notação">
      <header>
        <h2>Notação</h2>
        <button type="button" className="close-button" onClick={onClose}>Fechar</button>
      </header>
      <div className="field-row">
        <NameField label="Nome do diagrama" value={diagram.title} onSave={onRename} />
      </div>
      <h3>Tipos</h3>
      <ul className="type-list">
        {notation.nodeTypes.map((type) => (
          <NodeTypeRow key={type.id} type={type} used={usage[type.id] ?? 0} onChange={onChange} />
        ))}
      </ul>
      <button type="button" className="add-type" onClick={() => onChange({
        op: 'addNodeType', name: 'Novo tipo', color: NOTE_COLORS[notation.nodeTypes.length % NOTE_COLORS.length]?.id ?? 'yellow', description: '',
      })}>+ Novo tipo</button>
      <h3>Conexões</h3>
      <ul className="type-list">
        {notation.edgeTypes.map((type) => <EdgeTypeRow key={type.id} type={type} onChange={onChange} />)}
      </ul>
      <button type="button" className="add-type" onClick={() => onChange({ op: 'addEdgeType', name: 'Nova conexão', arrow: 'fim', description: '' })}>
        + Nova conexão
      </button>
    </aside>
  )
}
