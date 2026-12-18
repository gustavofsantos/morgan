import type { Arrow, Diagram, EdgeType, NodeType, NotationChange } from '@morgan/protocol'

import { Select } from '../ui/Select'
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
  { id: 'fim', label: 'With arrow' },
  { id: 'dois_lados', label: 'Both ends' },
  { id: 'nenhuma', label: 'No arrow' },
]

const members = (count: number) => (count === 0 ? 'No members' : `${count} ${count === 1 ? 'member' : 'members'}`)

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
      <div className="swatches" role="group" aria-label={`Color of ${type.name}`}>
        {NOTE_COLORS.map((color) => (
          <button key={color.id} type="button" className={color.id === type.color ? 'swatch on' : 'swatch'} aria-label={color.name}
            aria-pressed={color.id === type.color} style={{ background: color.fill }}
            onClick={() => onChange({ op: 'updateNodeType', node_type: type.id, color: color.id })} />
        ))}
      </div>
      <NameField label="Type name" value={type.name}
        onSave={(name) => onChange({ op: 'updateNodeType', node_type: type.id, name })} />
      <span className="type-count">{members(used)}</span>
      <button type="button" className="type-remove" disabled={used > 0}
        title={used > 0 ? 'A type in use can’t be deleted' : undefined}
        onClick={() => onChange({ op: 'removeNodeType', node_type: type.id })}>Remove</button>
    </li>
  )
}

function EdgeTypeRow({ type, onChange }: { type: EdgeType; onChange: Props['onChange'] }) {
  return (
    <li className="type-row">
      <NameField label="Connection name" value={type.name}
        onSave={(name) => onChange({ op: 'updateEdgeType', edge_type: type.id, name })} />
      <Select label={`Arrow of ${type.name}`} value={type.arrow} options={ARROWS}
        onChange={(arrow) => onChange({ op: 'updateEdgeType', edge_type: type.id, arrow })} />
    </li>
  )
}

/** The notation of one diagram: its name, its node types (with the members that use them), and its connection types. */
export function NotationPanel({ diagram, usage, onChange, onRename, onClose }: Props) {
  const { notation } = diagram
  return (
    <aside className="float notation-panel" aria-label="Notation">
      <header>
        <h2>Notation</h2>
        <button type="button" className="close-button" onClick={onClose}>Close</button>
      </header>
      <div className="field-row">
        <NameField label="Diagram name" value={diagram.title} onSave={onRename} />
      </div>
      <h3>Types</h3>
      <ul className="type-list">
        {notation.nodeTypes.map((type) => (
          <NodeTypeRow key={type.id} type={type} used={usage[type.id] ?? 0} onChange={onChange} />
        ))}
      </ul>
      <button type="button" className="add-type" onClick={() => onChange({
        op: 'addNodeType', name: 'New type', color: NOTE_COLORS[notation.nodeTypes.length % NOTE_COLORS.length]?.id ?? 'yellow', description: '',
      })}>+ New type</button>
      <h3>Connections</h3>
      <ul className="type-list">
        {notation.edgeTypes.map((type) => <EdgeTypeRow key={type.id} type={type} onChange={onChange} />)}
      </ul>
      <button type="button" className="add-type" onClick={() => onChange({ op: 'addEdgeType', name: 'New connection', arrow: 'fim', description: '' })}>
        + New connection
      </button>
    </aside>
  )
}
