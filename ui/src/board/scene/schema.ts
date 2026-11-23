// Which record types and fields this build knows. A reader skips ops on an unknown record type and
// ignores unknown fields (data-model "Record type is fixed at creation"). A feature that adds a
// record type or field adds it here; nothing else changes.

const COMMON = ['type', 'x', 'y', 'w', 'h', 'rotation', 'z', 'parent', 'locked', 'created_at', 'archived_at'] as const

const FIELDS = new Map<string, ReadonlySet<string>>([
  ['board', new Set(['type', 'title', 'pinned', 'archived_at', 'tag_ids'])],
  ['node', new Set([...COMMON, 'kind', 'content_id', 'mode', 'minimized_size', 'expanded_size'])],
  // Connectors v2 (#156): anchors live inside `from` and `to`; connectors/spec.ts reads the rest.
  ['connector', new Set([...COMMON, 'from', 'to', 'label', 'style', 'routing', 'arrows', 'label_at', 'bend'])],
  // `shape` is the type (shapes.ts), `text` its plain text, `style` its palette choices (#155).
  ['shape', new Set([...COMMON, 'shape', 'text', 'style'])],
  // Board text (#157): rich text as one JSON field, its size, alignment, and whether its width is set.
  ['text', new Set([...COMMON, 'blocks', 'size', 'align', 'wrap'])],
  // Their own issues add fields here (#163 frame, #159 group).
  ['frame', new Set(COMMON)],
  ['group', new Set(COMMON)],
])

export const isKnownRecordType = (type: string): boolean => FIELDS.has(type)

export const isKnownField = (type: string, field: string): boolean => FIELDS.get(type)?.has(field) === true

/** Record types that sit on the canvas and so carry geometry (x, y, w, h). */
export const isPlaced = (type: string): boolean => type !== 'board' && type !== 'connector'
