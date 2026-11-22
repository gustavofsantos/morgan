// Which record types and fields this build knows. A reader skips ops on an unknown record type and
// ignores unknown fields (data-model "Record type is fixed at creation"). A feature that adds a
// record type or field adds it here; nothing else changes.

const COMMON = ['type', 'x', 'y', 'w', 'h', 'rotation', 'z', 'parent', 'locked', 'created_at', 'archived_at'] as const

const FIELDS = new Map<string, ReadonlySet<string>>([
  ['board', new Set(['type', 'title', 'pinned', 'archived_at', 'tag_ids'])],
  ['node', new Set([...COMMON, 'kind', 'content_id', 'mode', 'minimized_size', 'expanded_size'])],
  ['connector', new Set([...COMMON, 'from', 'to', 'label', 'style'])],
  // Their own issues add fields here (#155 shape, #157 text, #163 frame, #159 group).
  ['shape', new Set(COMMON)],
  ['text', new Set(COMMON)],
  ['frame', new Set(COMMON)],
  ['group', new Set(COMMON)],
])

export const isKnownRecordType = (type: string): boolean => FIELDS.has(type)

export const isKnownField = (type: string, field: string): boolean => FIELDS.get(type)?.has(field) === true

/** Record types that sit on the canvas and so carry geometry (x, y, w, h). */
export const isPlaced = (type: string): boolean => type !== 'board' && type !== 'connector'
